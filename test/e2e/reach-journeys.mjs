// The journey catalogue for reach.mjs (U46): who, how often, on what, the
// tap budget that frequency allows (UX "Tap budgets"), whether the entry
// should be on screen without scrolling or a menu, where the answer lives
// (UX §4ad "Questions and where people look") and the shortest real path on
// master. A journey that has no path today carries `noPath` with the reason.
//
// Fields: id, persona, title, freq (daily|weekly|monthly|rare|once), device
// (phone|desk), budget (taps from the start, act included), fold (the entry
// should be visible without scrolling or a menu), home (where §4ad puts the
// answer), now (where it lives today, when that differs), steps (from `/`),
// goal (the element that answers the persona's question or completes the
// action: a row, a value, the button that does it; never a heading, a tab or a
// section that is there whatever the answer, K20), act (the final tap is the
// act itself: counted, not performed), trigger ({kind, path, steps}: the
// natural start: a notice, the bell, a shared link, a page the person is
// already on), moment (hands-free, one-hand, glance or desk: when and how the
// persona does it, from its persona and trigger), who (the PERSONAS.md ID, R1–R22 or M1–M4,
// when the journey stands for a persona the fixture has no person for), noPath
// (no path on master: the reason, reported as noPath so the gap stays visible;
// K22 gives every persona and workflow-map step without a journey one), gap
// (a measured route whose goal is not built yet: '<item>: what is missing';
// reach prints GAP with that item while it breaks and FAILs once it passes, O09).
// 'one-hand' means an instrument in hand: one coarse tap or a pedal, never a drag.
//
// Personas (reach.mjs): leider Sanne, lid Jules, nieuw Kees, invaller Vera,
// uitgenodigd Mila (joined through an invite link in the fixture), aanhang Joris, zonderband Femke, muzikantnieuw Puck, tweebands Anna, admin Noor, beheerzonderband Olaf (admin in no band), moderator Finn,
// bemiddelaar Marit, organisator Olga, bezoeker (signed out), leerling.
import {coverLookup} from './cover-fixture.mjs';
const nav = (name, o = {}) => ({ op: 'nav', name, ...o });
const tap = (spec, o = {}) => ({ op: 'tap', spec, ...o });
const ctx = (spec, o = {}) => ({ op: 'ctx', spec, ...o });
const type = (spec, text, o = {}) => ({ op: 'type', spec, text, ...o });
const hover = (spec, o = {}) => ({ op: 'hover', spec, ...o });
const stroke = (spec, o = {}) => ({ op: 'stroke', spec, ...o });
const T = (t, o = {}) => tap({ t, ...o }, o);
const menu = t => tap({ t, in: '.pop', sel: '[role=menuitem],button' });
const pick = (spec, value, o = {}) => ({ op: 'pick', spec, value, ...o });
const selword = (word, o = {}) => ({ op: 'selword', word, ...o });
// The song page on a phone (U86): ⋯ in the object header opens the grouped song actions as a sheet.
const objMore = tap('.view.active .objhead .objmore', { vp: 390, opener: true });
const sheetItem = (t, o = {}) => tap({ t, in: '.pop', sel: '[role=menuitem]' }, o);
const opmaak = [tap('#pLay')];
const songMore = [tap('#sInfo', { vp: 1440, opener: true }), objMore];
const admTab = (k, label) => [tap(`#admTab-${k}`, { vp: 1440 }), pick('select[aria-label=Beheeronderdeel]', k, { vp: 390 })];
// Past evenings live in Agenda → Geweest (K27, band leader's decision of 20 Dec 2026), next to Komend and
// Maand: Agenda on a phone, Agenda on the desk rail, then the Geweest tab. Each row opens its Erna.
const sessions = [nav('agenda', { vp: 390 }), nav('planner', { vp: 1440 }), tap('.view.active [data-agseg=geweest]')];
const lastEvening = tap('#gw .snPast a.snLine[href*="/afspraak/"]');
// A song's takes panel in Opnames (K27): Liedjes → the song's row; its take opens from its name.
const takeSong = (t = '^Zomerregen') => T(t, { in: '.view.active', sel: '.rs-row' });
const songTakes = t => [nav('opnames'), takeSong(t)];
const takePage = tap({ sel: '.sRecs .sr-t[data-take] .sr-o', in: '.view.active' });
// W25: the take row itself opens the take (here its length, away from the row's links and buttons).
const takeRow = tap({ sel: '.sRecs li.sr-t[data-take] > .rtime', in: '.view.active' });
const SEE = 'h1,h2,h3,h4,legend,label,summary,button,a,th,dt,b,strong,p,li,[role=tab],[role=switch],input,select,textarea';
const see = (t, o = {}) => ({ t, sel: SEE, ...o });
// E87: the repertoire filters are kept on the device; a journey that sets them clears them again.
const clearSongFilters = p => p.ev(`if (location.protocol.startsWith('http')) for (const k of Object.keys(localStorage)) if (k.startsWith('akkoord.songs.filters.')) localStorage.removeItem(k)`);
const BUDGET = { daily: 2, weekly: 3, monthly: 4, rare: 6, once: 3 };
// The real-world moment (K20): hands-free while playing or singing, one-hand standing with an
// instrument, glance on stage or on the bus, desk at home with both hands. reach.mjs fails a
// hands-free journey that needs any tap or key press in the moment, whatever its budget.
export const MOMENTS = ['hands-free', 'one-hand', 'glance', 'desk'];
// Ik is the avatar on a phone (U85): its name row opens Ik.
const ik = [nav('ik', { vp: 1440 }), tap('#whoBtn', { vp: 390 }), tap({ t: 'geld, muzikantkaart', in: '.pop', sel: '[role=menuitem]' }, { vp: 390 })];
// Grepen is a tool of the loop (U85; off the desktop rail too, 19 Dec 2026): Oefenen → Grepen at every width.
const grepen = [nav('oefenen'), tap('#prGrips')];
// Agenda on a phone (U85): the Planner in one tab. Komend comes first (what is next, its set,
// and the line "Nog jouw antwoord" that points to each day sheet: Kom je? is answered there
// only, U99a); Maand is one tap away. Setlijsten is a place of its own (M32): Meer → Setlijsten.
const agenda = nav('agenda', { vp: 390 });
const upcoming = [agenda, nav('planner', { vp: 1440 })];
const month = [...upcoming, tap('#vAgenda [data-agseg=maand]')];
// The next gig's set: Setlijsten → the set at 1440; the first event's set in Komend on a phone.
// In the page: the presence list in the top bar also names the set when a bandmate has it open.
const nextSet = [nav('setlijsten', { vp: 1440 }), tap({ t: 'Live aan de kade', in: '.view.active', sel: '[data-id],button' }, { vp: 1440 }), agenda, tap('#agList .agset', { vp: 390 })];
// The phone menu proxies the current set controls. Loading the songs replaces
// them. Wait for a song duration in the curve (m:ss) before opening that menu.
const setMore = tap('#vSets.active:has(#lCurve .vlb[aria-label*=":"]) .objhead .objmore', { vp: 390, opener: true });
// showBand selects the initial settings group after both panels load. An
// earlier tap on a phone can be undone by that initial selection.
const bandGroup = group => tap(`#bSet:has(#rustBox > *):has(#closeBox > *) #bJump [data-jump="${group}"]`, { vp: 390 });
// An Ik section: the tab from 701 px, the row of Overzicht's section list on a phone (U92); both carry data-tab.
const ikSec = (tab, t) => T(t, { in: '#vIk', sel: `[data-tab=${tab}]` });
const songs = [nav('liedjes')];
// A chord list typed above its words (K84): the last line's first chord is the unsure one.
const CHORDLIST = 'Title: Wind\n\n[Couplet]\nAm F\nTegen de wind in, trappen maar door\nC G Am\nelke kilometer een kilo meer\nC G\ner staat een doos met brieven\n';
// The Scene's forum (SC01): Scene → Pleinen (a tab), then a plein.
const pleinen = [nav('scene'), tap('#scTabs a[data-tab=pleinen]')];
const utrechtPlein = T('Utrecht', { in: '#plAll', sel: '.plcard a' });
// A known question can be found again by title even after its unread dot is gone.
const bassQuestion = [tap('#srchBtn'), type('#srch input', 'Snaren voor de bas', { enter: true })];
// Ik → Instellingen in four tabs by where a setting acts (P0-30, S97 §4, V2): the avatar menu
// opens the tab that holds the group, then a folded row's Wijzigen.
const SET_TAB = { weergave: '^Overal', meldingen: '^Overal', muziek: '^Overal', luisteren: '^Overal',
  jij: '^Per band', bandmeldingen: '^Per band', vertrekken: '^Per band', hier: '^Dit apparaat', 'dit-apparaat': '^Dit apparaat', anders: '^Dit apparaat',
  account: '^\\s*Account\\s*$', apparaten: '^\\s*Account\\s*$', privacy: '^\\s*Account\\s*$', gegevens: '^\\s*Account\\s*$' };
const inst = (group, row) => [...who, menu(SET_TAB[group]), ...(row ? [tap(`[data-unfold="${row}"]`)] : [])];
const who = [tap('#whoBtn')];
const bell = { kind: 'bell', path: '/liedjes', steps: [tap('#noticeBtn')] };
// From the start page (U70): Straks links to the next event's setlist; Gemist opens a new recording on the evening strip.
const straksSet = tap('#tStraks [data-setlist]');
// A page-turn pedal on Podium (PageDown), pressed until the page shows what `until` checks.
const pedalTo = (until, max = 12, ready) => ({ op: 'press', key: 'PageDown', input: 'pedal', until, max, ...(ready ? { ready } : {}) });
const newRec = tap('#jdCatchup [data-news=recording][href^="/afspraak/"]');
// A Liedjes row's takes ("2 takes"): a tap opens the song with its takes in Bronnen (J40).
const rowTakes = id => `#sList [data-k="b${id}"] [data-takes]`;
// Leading on Podium: the band's chunk moved on (or the next song came).
const leadTurned = "return !!document.querySelector('#stage .ak-chunk.cur')&&(document.querySelector('#stage .ak-chunk.cur').dataset.chunk!=='0'||document.getElementById('stageQ').textContent.startsWith('2/'))";

export const EXPLORE_PATHS = c => {
  const band = ['/', '/vandaag', '/liedjes', `/liedjes/${c.ids.zomerregen}`, '/setlijsten', `/setlijsten/${c.demo.set}`, '/planner', '/oefenen', '/opnames', '/agenda/geweest', '/overleg', '/scene', '/agenda', '/band', '/band/leden', '/band/instellingen', '/band/pot', '/ik', '/ik/agenda', '/ik/instellingen', '/ik/account', '/ik/privacy', '/ik/muzikantkaart', '/ik/wiebetaaldwat', '/grepen'];
  return {
    lid: band,
    leider: ['/', '/band/leden', '/band/instellingen', '/band'],
    invaller: ['/', '/oefenen', '/band/leden', '/ik', '/planner', '/overleg'],
    aanhang: ['/', '/agenda', '/opnames', '/overleg', '/ik', '/scene'],
    zonderband: ['/', '/afscheid', '/ik', '/ik/muzikantkaart', '/scene'],
    tweebands: ['/', '/ik/agenda'],
    admin: ['/', '/beheer'],
    beheerzonderband: ['/', '/beheer'],
    moderator: ['/', '/overleg', '/scene'],
    bemiddelaar: ['/', '/bemiddeling'],
    bezoeker: ['/', `/p/${c.slug}`, '/uitagenda'],
    leerling: [c.lesbrief || '/'],
    organisator: ['/avond'],
  };
};

// The hand budget is separate from route length. Preparation and genuine
// pedal presses remain in total taps. A keyboard action takes a free hand.
export function checkMoment(id, o) {
  if (!MOMENTS.includes(o.moment) || !['none', 'one', 'both'].includes(o.hands)
      || !['screen', 'chart', 'glance', 'band'].includes(o.eyes)
      || !['quiet', 'ambient', 'rehearsal', 'stage'].includes(o.noise)
      || !Number.isInteger(o.momentBudget) || o.momentBudget < 0)
    throw Error(`journey ${id}: missing or invalid hands, eyes, noise or moment budget`);
  if ((o.moment === 'hands-free' || o.hands === 'none') && (o.hands !== 'none' || o.momentBudget !== 0))
    throw Error(`journey ${id}: playing requires zero hand actions`);
}
// A setup failure or a missing measurement is never an exclusion.
export function checkPath(id, o) {
  if ('none' in o || o.trigger?.none) throw Error(`journey ${id}: use noPath for a written exclusion`);
  if ('noPath' in o) {
    if (typeof o.noPath !== 'string' || !o.noPath.trim() || /[\r\n]/.test(o.noPath))
      throw Error(`journey ${id}: noPath needs a one-line reason`);
    if (['start','steps','goal','trigger','alts','prep','act'].some(k=>k in o))
      throw Error(`journey ${id}: noPath cannot hide a route`);
    return;
  }
  if (!Array.isArray(o.steps) || !(typeof o.goal === 'string' ? o.goal.trim() : o.goal?.t || o.goal?.sel))
    throw Error(`journey ${id}: provide steps and a goal or a written noPath`);
  // A known gap (O09): the route is measured and its goal is the outcome the closing item builds.
  // While it breaks it prints GAP with that item and keeps the run green; once it passes it FAILs,
  // so the build that closes it drops the field. Never on a journey that passes today.
  if ('gap' in o && (typeof o.gap !== 'string' || !/^[A-Z]\d{2,3}\b/.test(o.gap) || /[\r\n]/.test(o.gap)))
    throw Error(`journey ${id}: gap names the item that closes it, e.g. 'E59: …'`);
  if (o.trigger && (!o.trigger.path || (o.trigger.steps !== undefined && !Array.isArray(o.trigger.steps))))
    throw Error(`journey ${id}: incomplete trigger route`);
}
export function countStep(out, step, record) {
  out.taps += record.taps;
  if (step.pre) record.pre = true;
  else if (step.op === 'press' && step.input === 'pedal') out.pedal = (out.pedal || 0) + record.taps;
  else out.momentTaps += record.taps;
}

// One pedal event can change both a section and a page. Report its primary
// effect once. A move into slot two never proves a chunk change in slot one.
// A section marker that was not drawn yet on one side says nothing about a
// section change (a busy runner read the sheet before its .ak-now).
export function stageEffect(from, to) {
  if (from.slot !== to.slot) return 'slot';
  if (from.section !== undefined && to.section !== undefined && from.section !== to.section) return 'section';
  if (from.chunk !== to.chunk) return 'chunk';
  if (from.page !== to.page) return 'page';
  return 'unchanged';
}

export const overMoment = (j, result) => result.momentTaps > j.momentBudget;

export const JOURNEYS = c => {
  const m = c.day(4).slice(0, 7), prop = c.day(4), gigDay = c.day(6);
  const promoSheet = tap(`[data-a=announce][data-id="${c.announcedGig}"]`);
  const chooseAudience = field => field==='followers' || field==='promo' ? [tap(`#gigAnnounce [name=audience][value=${field==='followers'?'scene':'public'}]`)] : [];
  const promoTrigger = field => ({ kind: 'the confirmed gig in the planner', path: `/planner/${c.day(40).slice(0,7)}?event=${c.announcedGig}`, steps: [promoSheet,...chooseAudience(field)] });
  const gig = `/planner/${gigDay.slice(0, 7)}?event=${c.demo.jam}`;
  const startRelease=[nav('scene'),tap('#vScene [data-release-start]')];
  const fileRelease=[...startRelease,tap('#releaseStart [data-source=file]'),{op:'release-file',name:'01 - Zomerregen (master) 24bit.wav',title:'Zomerregen'}];
  const confirmRelease=tap('#relDlg[open] #relSave:enabled');
  const releaseGoal=see('Zomerregen',{sel:'#relDone[open] h3'});
  const releaseRoute={moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:6,prep:c.prepareRelease,cleanup:c.clearRelease,goal:releaseGoal};
  const reviewSource = [tap('#rMain [data-a=more]', { vp: 1440 }), tap('#rMain [data-a=srcdel]', { vp: 1440 }),
    objMore, sheetItem('^Hele opname verwerken', { vp: 390 })];
  const cutMenu = tap('.sRecs .sr-t[data-take] [data-rm]', { opener: true });
  const chooseInstrument = [tap('.songRoles [data-role=add]'), tap('.songRoles .srExtra summary'),
    pick('.songRoles .srExtra[open] select[name=instrument]', 'zang')];
  // The chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on.
  const addPart = [tap('#sRoles'), tap('#ownPart[open] [data-own=lineup]'), ...chooseInstrument];
  const importLyrics = [...songMore, tap('.pop [data-a=lyrics]'), tap('#fillPane [data-card=lyrics] [data-card-tab=paste]')];
  const startStage = tap('[data-a=playall]', { pre: true, wait: 8000 });
  const nextSong = [startStage, tap('#stagePlay', { pre: true, opt: true }),
    pedalTo("return document.getElementById('stageQ').textContent.startsWith('2/')")];
  const bassLine = [ctx({t:'In de avond',sel:'#pages .ak-ly'}),menu('Tab hieronder'),tap('#tabEdit .tgpad [data-k="3"]')];
  const fixFret = [tap('#pages .ak-sf[data-fret-row="12"][data-col="3"]'),tap('#tabEdit.tgfix [data-k="5"]')];
  const addTab=[tap('#edTab',{vp:1440}),tap('#edAdd',{vp:390}),sheetItem('^Tab',{vp:390})];
  const horns = [ctx({t:'In de avond',sel:`#vSongs[data-sheet-key="b${c.ids.blazerstraat}:0"] #pages .ak-ly`}),{...menu('Tab hieronder'),releaseResponse:true},tap('#tabEdit .tgpad [data-k="F#"]')];
  const partsMenu=[tap('#edParts',{vp:1440}),tap('#edMore',{vp:390})];
  const labelParts=[...partsMenu,menu('Tabs zonder partij labelen')];
  const undoFold=[{op:'replace',spec:'#textPane:has(#srcHl .h-summary) #src',text:{from:'De boot vaart uit',to:'De vloot vaart uit'}},...partsMenu,menu('Alles open'),{op:'undo',spec:'#src'}];
  // The phone editor fills the screen. Once it is open the selected
  // text tab is visible in place of the song toolbar's edit toggle.
  const editText = (pre=false) => tap('#pEdit, #vSongs.active.has-song[data-edit="1"] #textTab[aria-selected="true"]', {opt:true,pre});
  const pasteTab = [editText(),tap('#src'),{op:'paste',spec:'#src',text:'G|-----|\nD|-----|\nA|-3---|\nE|-----|'}];
  const stageMenu = tap('#stageMore', {vp:390, opener:true});
  const onStage = steps => ({
    prep: c.stageFresh,
    steps: [...nextSet.map(s => ({ ...s, pre: true })), startStage, ...steps],
    alts: [[{ ...straksSet, pre:true }, startStage, ...steps]],
    trigger: { ...openSet, steps:[startStage, ...steps] }
  });
  // The lease belongs to the page that leads (its client id): its own pagehide path stops it, as leaving the page does.
  // Stop leading through Samen's own menu (Stoppen): the run's page keeps its client id across the
  // next run's in-app navigation, so a lease left behind reads as "Jij leidt" and Samen leiden is gone.
  // pagehide (stop with keepalive) is the fallback when the menu is not there.
  const stopLeading = async p => {
    try {
      if (await p.ev(`return document.getElementById('samen')?.dataset.mode==='lead'`)) {
        await p.ev(`document.getElementById('samen').click()`);
        await p.until(`return [...document.querySelectorAll('.pop [role=menuitem],.pop button')].some(b=>/^Stoppen/.test(b.textContent.trim()))`, 3000);
        await p.ev(`[...document.querySelectorAll('.pop [role=menuitem],.pop button')].find(b=>/^Stoppen/.test(b.textContent.trim()))?.click()`);
        await p.until(`return document.getElementById('samen')?.dataset.mode!=='lead'`, 5000);
      }
      if (await p.ev(`return document.getElementById('samen')?.dataset.mode==='lead'`)) await p.ev(`dispatchEvent(new Event('pagehide'))`);
      await new Promise(r => setTimeout(r, 300));
    } catch {}
  };
  const leadSection = [startStage, {...stageMenu, pre:true}, tap('#samen[data-mode=start]', { pre: true }), pedalTo(leadTurned, 6, `return !!document.querySelector('#stage .ak-chunk.cur')`)];
  const openSet = { kind: 'the open setlist before the first song', path: `/setlijsten/${c.demo.set}` };
  // The test browser holds the second-way sheet back (cdp.mjs); a newcomer's journey counts it (A2 FT-5):
  // a Later from long ago lets it ask again, and the init script keeps a value that is already there.
  const secondWayDue = p => p.ev(`localStorage.setItem('akkoord.secondWayLater','1')`);
  const J = (id, persona, freq, device, title, o) => {
    checkMoment(id, o);
    checkPath(id, o);
    // Existing report readers consume none. Keep it derived from the sole declaration.
    return { id, persona, freq, device, title, budget: BUDGET[freq], fold: ['daily', 'weekly', 'once'].includes(freq), ...o, none: o.noPath };
  };
  const demoFile=[tap('#tDemo [data-demo]'),tap('#releaseStart [data-source=file]'),
    {op:'release-file',name:'zondagmiddag_demo_v3_FINAL.wav',title:'Zondagmiddag'}];
  const coverSearch=[type('#sFind','Dwaallicht – Zon op de kade'),tap('#sList [data-find-cover]'),tap('#imHits button')];
  const day = d => `.pday[data-day="${d}"]`;
  // The date opens the appointment, the separate answer button opens the day sheet.
  const daySheet = (_d, ev) => [...upcoming, tap(`#agList [data-gig="${ev}"] .aganswer`)];
  const introduction = [tap('#plJoined [data-kind=cafe] .grow>a'), T('Stel je voor', { in:'#plTopics', sel:'a' })];
  const answerGoal = '#inspB .plkom [data-ans=kan]';
  const otherBandAsk = tap('#agOpen:has(a[data-askday]:not([href^="/b/koperkapel/planner/"])) a[data-askday][href^="/b/koperkapel/planner/"]');
  const askLine = [...upcoming, tap(`#agAsks [data-askday="${prop}"]`)];
  // The day sheet on a phone (U87): management sits behind ⋯ in Kom je? on top, one grouped sheet.
  const manage = tap('#inspB .plkom [data-a=manage]', { vp: 390, opener: true });
  return [
    // ---------------- lid (Jules) ----------------
    J('lid-next', 'lid', 'daily', 'phone', 'When and where is my next rehearsal or gig?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Vandaag → Straks',
      steps: [nav('vandaag')], goal: { t: 'repetitie|optreden', in: '#vToday,.view.active', sel: 'a' } }),
    // U96 (the Spoor): a glance at the band's loop on opening Akkoord; the next step is one tap away.
    J('lid-loop-next', 'lid', 'weekly', 'phone', "Where is the band in its loop, and what is my next step? (U96; on Band → Overzicht since P0-24)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Band → Overzicht → Muziek maken → Jouw volgende stap', act: true,
      steps: [nav('band')], goal: '#wLoop .lpcall .lpgo' }),
    J('lid-status-why', 'lid', 'weekly', 'phone', 'Why is this song on Klaar, and was that set by hand? (P0-24: the status works itself out)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Liedjes → the row\'s ⋯ (Status first) → the line under the choices',
      steps: [...songs, tap('#sList [data-song-menu]')], goal: { t: '^(Vanzelf|Met de hand)', in: '.pop', sel: '.ctxi' },
      trigger: { kind: 'the song list (already open)', path: '/liedjes', steps: [tap('#sList [data-song-menu]')] } }),
    J('lid-first', 'lid', 'daily', 'phone', 'What needs me first today? (U58)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Vandaag → the largest tile (master)',
      steps: [nav('vandaag')], goal: '#jdTiles>[data-master]' }),
    // J44: what waits for you comes first (UX §4af): a tile of his (a vote, his next step) in view on opening.
    J('lid-waits', 'lid', 'daily', 'phone', 'A glance between other things: what waits for me, without scrolling (J44)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Vandaag → the first tiles: Nu, then what is yours',
      steps: [nav('vandaag')], goal: '#jdTiles>[data-mine]' }),
    J('lid-which', 'lid', 'weekly', 'phone', 'Which days still need my answer? (U74, U99a)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Agenda → Nog jouw antwoord (one line on top); Agenda → Komend shows the same line',
      steps: upcoming, goal: '#agAsks [data-askday]' }),
    J('lid-answer', 'lid', 'weekly', 'phone', 'Answer availability for a proposed rehearsal (U99a)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'the day sheet → Kom je?; Straks (one question line), Komend and the badge only point there (I09)', act: true,
      steps: [nav('vandaag'), tap('#tKom')], alts: [askLine], goal: answerGoal,
      trigger: { kind: 'push', path: `/planner/${m}?event=${c.prop}` } }),
    // E13 (leader 22 Dec, "Kan en Kan niet in de melding"): the ask answers where it arrives, outside the app.
    J('passief-antwoord-push', 'lid', 'weekly', 'phone', 'Answer a date ask from the notification itself, without opening the app (E13)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, home: 'the notification → Kan or Kan niet (Misschien: a tap on it opens the day sheet)',
      noPath: 'a notification button is outside any page; covered by notify.mjs: 1 tap (Kan in the pushed notification), the service worker answers with the device\'s session' }),
    // G22 (leader 23 Dec, I21): the date and the vote answer from the group chat's link, signed out.
    J('passief-kom-je-groepslink', 'lid', 'weekly', 'phone', 'Say whether I come from the link in the group chat, signed out (G22)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'the group chat → the date\'s link → Kan, Misschien or Kan niet on my row',
      noPath: 'the link is opened from the group chat, outside the app shell; covered by groepslink.mjs: 1 tap from the chat to the page, 1 tap on the answer, no sign-in or name question' }),
    J('passief-stemmen-groepslink', 'lid', 'monthly', 'phone', 'Vote on a song proposal from the link in the group chat, signed out (G22)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'the group chat → the proposal\'s link → Ja, Nee or Maakt niet uit on my row',
      noPath: 'the link is opened from the group chat, outside the app shell; covered by groepslink.mjs: 1 tap from the chat to the page, 1 tap on the vote' }),
    J('stil-antwoord-mail', 'lid', 'weekly', 'phone', 'Answer a date ask from the mail, signed out (E13)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'the mail → Kan or Kan niet → the question → the button (Toch anders on the confirmation)',
      noPath: 'e-mail is off on this server (no relay configured); covered by buiten.mjs: the link in the mail, then 1 tap on the question page (a link scanner never answers)' }),
    // U87: on a phone the day sheet opens on Kom je? with how the answers stand; the names follow under Wie komt er?.
    J('lid-day-who', 'lid', 'weekly', 'phone', 'Look at a day and see who comes (U87)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 3, home: 'Agenda → the answer button → the day sheet (Kom je? on top)',
      steps: daySheet(prop, c.prop), goal: '#inspB .plwho dd',
      trigger: { kind: 'push', path: `/planner/${m}?event=${c.prop}` } }),
    // K47: the date is the page. Vandaag's next appointment (or its notice) opens /afspraak/{id}:
    // Kom je? with how the answers stand on top, readable in one look on the bus.
    J('lid-date-page', 'lid', 'weekly', 'phone', 'Open the next rehearsal and see what it asks: Kom je?, who comes (K47)', { home: 'the afspraak page → Vóór (one Kom je? line under Klaar voor; I09: answered in the day sheet)', moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3,
      steps: [tap('#tStraks a.tmain')], goal: '#vAfspraak .afkomline',
      trigger: { kind: 'push', path: `/afspraak/${c.prop}` } }),
    // E11: the regelaar puts the date in the band's group chat: Delen on the date's page hands the share
    // sheet one line (day, time, place, Kun je?) and a link that opens the page with Kom je? on top.
    J('leider-delen-groepsapp', 'leider', 'weekly', 'phone', 'Put the coming date in the band\'s group chat with Kun je? and a link (E11)', { home: 'the afspraak page → Delen', moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 2, act: true,
      steps: [tap('#tStraks a.tmain')], goal: '#vAfspraak.active [data-share]',
      trigger: { kind: 'the date page', path: `/afspraak/${c.prop}`, steps: [] } }),
    // E11 (leader 22 Dec, "Open zetten"): Delen stands open on a confirmed gig's card in the day view.
    J('leider-delen-optreden', 'leider', 'monthly', 'phone', 'Put a confirmed gig in the group chat from the day view (E11)', { home: 'Agenda → the day → the gig card → Delen', moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 3, act: true,
      steps: daySheet(null, c.announcedGig), goal: `#insp .plev[data-ev="${c.announcedGig}"] [data-share]`,
      trigger: { kind: 'the day view', path: `/planner/${c.day(40).slice(0, 7)}?event=${c.announcedGig}`, steps: [] } }),
    // K47: preparing a rehearsal at the desk: its programme (until now under Opnames) on the same page.
    J('leider-date-prep', 'leider', 'weekly', 'desk', 'Prepare the coming rehearsal: the programme and what we need (K47)', { home: 'the afspraak page → Vóór → Programma', moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      steps: [tap('#tStraks a.tmain')], goal: '#vAfspraak [data-b=agenda] #rAdd' }),
    // K47 step 2: one answer to "who plays?": every part of the date and who plays it, on the date's page.
    J('lid-wie-speelt', 'lid', 'weekly', 'phone', 'Who plays on the next date: every part and who plays it (K47)', { home: 'the afspraak page → Kom je? → the parts', moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3,
      steps: [tap('#tStraks a.tmain')], goal: '#vAfspraak [data-b=kom] .plslots .plslot' }),
    // K47 step 2: one date in another line-up (an acoustic set, an invaller on bass), without touching the standing one.
    // E88 (segment C20, coverbands): the second song of the set runs on from the first, one medley slot: the row's controls, Medley met vorige.
    J('cover-medley', 'leider', 'weekly', 'desk', 'Make two songs of the set one medley: one slot, one count-in (E88)', { home: 'the setlist → the row → Medley met vorige', moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, act: true,
      start: `/setlijsten/${c.demo.set}`, steps: [tap('#lItems li[data-i="1"] .n')], goal: '#lItems li[data-i="1"] .led:not([hidden]) [data-a=join][aria-pressed=false]' }),
    // E89 (segment C20, coverbands): an evening of sets split by the breaks; each set's length against its own target, changed from its line.
    J('cover-sets', 'leider', 'weekly', 'desk', 'See how long each set of the evening runs and give the second set its own target (E89)', { home: 'the setlist → the set\'s line → van 45 min (on a phone in Volgorde aanpassen, S43)', moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, act: true,
      start: `/setlijsten/${c.demo.set}`, steps: [objMore, sheetItem('^Volgorde aanpassen', { vp: 390 }), tap('#lItems li.lset[data-set="2"] [data-a=target]')], goal: 'dialog.dlg[open] input[type=number]' }),
    // E90 (segment C20, coverbands): on stage the room wants something else: swap the next song from Podium (Meer, or Wissel on a wide screen).
    J('cover-swap', 'leider', 'weekly', 'phone', 'On stage, swap the next song for one that fits the room (E90)', { home: 'Podium → Meer → the next song\'s section', moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 2, act: true,
      start: `/setlijsten/${c.demo.set}`, steps: [tap('.setl .lplay [data-a=playall]'), stageMenu, tap('#stageSwap .swbtn', {vp:1440})], goal: '#stageSwap .swbody [data-sw-song]' }),
    // W74 (I15): the set runs short or the room calls a song; the band's Achter de hand list is in the same
    // section, and one tap puts a song in before the next one. The band keeps Amazing Grace there for the journey.
    J('cover-achter-de-hand', 'leider', 'weekly', 'phone', 'On stage, add a song the band keeps Achter de hand (W74)', { home: 'Podium → Meer → Achter de hand', moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 2, act: true,
      prep: async p => p.ev(`await fetch('/api/setlists/reserve/${c.ids['amazing-grace']}',{method:'PUT',headers:{'X-Akkoord':'1'}})`),
      cleanup: async p => p.ev(`await fetch('/api/setlists/reserve/${c.ids['amazing-grace']}',{method:'DELETE',headers:{'X-Akkoord':'1'}})`),
      start: `/setlijsten/${c.demo.set}`, steps: [tap('.setl .lplay [data-a=playall]'), stageMenu, tap('#stageSwap .swbtn', {vp:1440})], goal: '#stageSwap .swres [data-sw-add]' }),
    J('leider-date-lineup', 'leider', 'monthly', 'desk', 'Switch a player off for one date and see who can take each part', { home: 'the afspraak page → Bezetting aanpassen', moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      steps: [tap('#tStraks a.tmain'), tap('#vAfspraak [data-b=kom] [data-a=lineup]')], goal: 'dialog.lued .luedl .luedm' }),
    // K07 (UX §4an): a link in the group chat to a setlist that was deleted. The gone page says so and leads to the list.
    J('lid-gone', 'lid', 'rare', 'phone', 'An old link to a setlist that is gone: what happened, and back to the list', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: 'the gone page → Setlijsten',
      start: '/setlijsten/987654', steps: [tap('#goneBack')], goal: '#vSets.active' }),
    J('lid-date-practice', 'lid', 'weekly', 'phone', 'Find my assigned parts for this rehearsal in set order', {
      moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Appointment → Oefenen',
      steps: [tap('#tStraks a.tmain'), tap('#vAfspraak [data-b=set] a[href*="/oefenen?"]')],
      trigger: {kind:'open rehearsal', path:`/afspraak/${c.demo.rehearsal}`, steps:[tap('#vAfspraak [data-b=set] a[href*="/oefenen?"]')]},
      goal: `#prDate[data-event="${c.demo.rehearsal}"] [data-pr-position] .prDatePart:not(:empty)` }),
    J('lid-practise', 'lid', 'weekly', 'phone', 'What should I practise?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Oefenen (werklijst)',
      steps: [nav('oefenen')], goal: '#prWork li' }),
    J('lid-oefenmaten', 'lid', 'weekly', 'desk', 'Heb ik genoeg geoefend?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Oefenen → Oefenmaten',
      steps: [nav('oefenen')], goal: '#prMaten .omBeat[aria-current=date]' }),
    // Two members reading the same song in their browser language. Restore
    // the default for the next journey on this reused tab, even on failure.
    ...[
      ['lid-song-en','en','lid','Print'],
      ['leider-song-de','de','leider','Drucken'],
    ].map(([id,lang,person,action]) => J(id, person, 'weekly', 'phone', `Print the original song in the ${lang} interface`, {
        moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:3, home:'Liedjes → song → Print', act:true,
        prep: async p => p.send('Emulation.setUserAgentOverride', { userAgent:await p.ev('return navigator.userAgent'), acceptLanguage:lang }),
        cleanup: async p => p.send('Emulation.setUserAgentOverride', { userAgent:'' }),
        steps:[...songs, tap(`[data-song-menu="${c.ids.zomerregen}"]`,{vp:390,opener:true}),T('Zomerregen',{sel:'[data-k]',vp:1440})],
        goal:{sel:`:is(#sPrint,.pop [role=menuitem]):lang(${lang})`, t:'^'+action} })),
    J('lid-chart', 'lid', 'daily', 'phone', 'Open the chart of a song', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Liedjes → song',
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: '#sStage' }),
    // P55/P58: with an Apple Pencil a still tap stays a tap and a hold opens the menu; a pen line on the
    // song page draws at once, without a mode (P58: no Tekenen first). The stroke is the act.
    // Tekenen (the pencil above the sheet; ⋯ → Tekenen op het blad on a phone) stays for a finger or a mouse.
    // The stroke waits for the sheet's ink layer: before it is attached the pen has nothing to draw on.
    J('lid-pen-ink', 'lid', 'weekly', 'phone', 'Write a note on the sheet with a pencil (P55, P58)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Song → draw on the sheet with the pen (no mode, P58)',
      prep: c.sheetShown, steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), stroke('#pages .ak-page:has(svg.ak-ink) .ak-ly:not(:empty)', { wait: 8000 })], goal: '#pages svg.ak-ink path[data-id]' }),
    J('lid-chart-search', 'lid', 'daily', 'desk', 'Find a song by typing its name', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Liedjes (search field) or Zoeken',
      // Enter opens the first song the search leaves (U70).
      steps: [...songs, type('#sFind', 'zomer', { enter: true })], alts: [[...songs, type('#sFind', 'zomer'), T('Zomerregen', { sel: '[data-k]' })]], goal: '#sStage' }),
    // E87 (C20): in the rehearsal room, "have we got something slow in G?": Filters, the key, the tempo; the
    // list answers. The filters stay on the device, so the journey clears them before and after.
    J('cover-filter', 'lid', 'weekly', 'phone', 'Find a slow song in G in the repertoire with the filters (E87)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 3, home: 'Liedjes → Filters → key and tempo',
      prep: clearSongFilters, cleanup: clearSongFilters,
      steps: [...songs, tap('#sFilter [data-ff]'), tap('#sfPanel [data-fk="G"]'), tap('#sfPanel [data-ft="slow"]')],
      trigger: { kind: 'Liedjes (already open)', path: '/liedjes', steps: [tap('#sFilter [data-ff]'), tap('#sfPanel [data-fk="G"]'), tap('#sfPanel [data-ft="slow"]')] },
      goal: { t: 'Amazing Grace', sel: '#sList button[data-k]' } }),
    J('lid-j10-pin', 'lid', 'weekly', 'phone', 'Open the short arrangement from the second occurrence in a shared set', {
      prep: c.sheetShown, moment: 'one-hand', hands: 'one', eyes: 'chart', noise: 'rehearsal', momentBudget: 1,
      home: 'Shared set → pinned song title', start: `/setlijsten/${c.pinnedSet}`,
      steps: [tap('#lItems li[data-i="1"] a.t')], goal: { sel:'#vSongs.active #pages .ak-ly', t:'Korte voorzet' } }),
    J('lid-setlist', 'lid', 'weekly', 'phone', "Open the gig's setlist", { gigDay: true, moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Setlijsten (and the event)',
      steps: [...nextSet], alts: [[straksSet]], goal: '#lItems li[data-i]' }),
    // M32 (A2 R1-13, "Overal eigen plek"): Setlijsten is a place of its own on both widths: the rail at 1440, Meer → Setlijsten on a phone; never a tab of Agenda.
    J('lid-setlijsten-place', 'lid', 'weekly', 'phone', 'Find all the band\'s setlists, not one date\'s set (M32)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Setlijsten (the rail; Meer → Setlijsten on a phone)',
      steps: [nav('setlijsten')], goal: '#vSets.active #lList li' }),
    // U85: on a phone Agenda opens on Komend, each rehearsal and gig with its set; at 1440 Vandaag → Straks names the next one and its set.
    J('lid-agenda-next', 'lid', 'weekly', 'phone', "What's next, and what's its set? (U85)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Agenda → Komend (phone); Vandaag → Straks',
      steps: [agenda, nav('vandaag', { vp: 1440 })], goal: '#agList .agrow .agset, #tStraks [data-setlist]' }),
    // J68: Komend scrolls inside its view down to the last date (the view is the one scroll owner under the header).
    J('lid-agenda-date', 'lid', 'weekly', 'phone', 'Open an appointment from the upcoming dates', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Agenda → Komend → appointment',
      steps: [...upcoming, tap(`#agList [data-gig="${c.prop}"] .agwhen`)], goal: '#vAfspraak.active .afphase' }),
    J('lid-agenda-rhythm', 'lid', 'weekly', 'phone', 'Open the proposed rehearsal from its note in the week', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Agenda → Komend → De maat',
      steps: [...upcoming, tap(`.deMaat [data-note="${c.prop}"]`)], goal: '#vAfspraak.active .afphase' }),
    J('leider-agenda-rest', 'leider', 'monthly', 'desk', 'Plan a rehearsal in a free week', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Agenda → Komend → a rest opens Plannen',
      steps: [...upcoming, tap('.deMaat a.dmRest')], goal: '#plForm [data-kind=repetitie]' }),
    J('lid-agenda-last', 'lid', 'monthly', 'phone', 'How far ahead is the band booked: the last date in Komend (J68)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Agenda → Komend',
      steps: upcoming, goal: '#agList > li:last-child .agwhen' }),
    J('lid-stage', 'lid', 'weekly', 'phone', 'Play the set on stage (Podium)', { gigDay: true, moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 1, home: 'Setlijst → Podium', act: true,
      steps: [...nextSet], alts: [[straksSet]], goal: '[data-a=playall]' }),
    J('lid-stage-alto', 'lid', 'weekly', 'desk', 'Read the written alto sax chords on a tablet stand (J85)', { moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0, home: 'Setlijst → Podium',
      noPath: 'The alto profile and 1024px tablet stand are covered by instruments.mjs. Reach uses the ordinary member profile at 390 and 1440.' }),
    // J57: on stage every song shows my part from its Bezetting ("Jij: Bas") and the grips for it; nothing to switch between songs.
    J('lid-stage-mypart', 'lid', 'weekly', 'phone', 'On stage, each song of the set shows my part and its grips (J57)', { moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 1, home: 'Setlijst → Podium: the sheet head names my part ("Jij: Bas")',
      steps: [...nextSet, tap('[data-a=playall]')], alts: [[straksSet, tap('[data-a=playall]')]], goal: { t: 'Jij: ', in: '#stage', sel: '.ak-s' } }),
    // U89: on a phone the set reads first and Podium sticks to the bottom: from Vandaag's Straks, the set for the next night, then Podium.
    J('lid-set-podium', 'lid', 'weekly', 'phone', "Open the setlist for Friday and start Podium (U89)", { gigDay: true, moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 1, home: 'Vandaag → Straks → Setlijst, then the sticky Podium', act: true,
      steps: [nav('vandaag'), straksSet], alts: [[...nextSet]], goal: '.setl .lplay [data-a=playall]',
      trigger: { kind: 'Vandaag (already open)', path: '/vandaag', steps: [straksSet] } }),
    J('lid-stage-next', 'lid', 'weekly', 'phone', 'Go straight to the next song before finishing this page', {
      moment:'one-hand', hands:'one', eyes:'glance', noise:'stage', momentBudget:1,
      home:'Podium → Volgende', ...onStage([tap('#stageSkip')]), goal:{sel:'#stageQ', t:'^2/'} }),
    // E81: the evening's kladblok, a loose line for myself or the band, from the account menu (outside an
    // evening: a loose evening of today) and from the Podium bar while the song stays in view.
    J('lid-pad-line', 'lid', 'weekly', 'phone', 'During an evening: jot down a loose line for myself or the band (E81)', {
      moment:'one-hand', hands:'one', eyes:'glance', noise:'rehearsal', momentBudget:2, act:true,
      home:'header → Kladblok during an evening; account menu → Kladblok', steps:[...who, menu('^Kladblok')], goal:'#pad:not([hidden]) #padIn' }),
    J('lid-pad-stage', 'lid', 'weekly', 'phone', 'On Podium: jot a line without losing the song (E81)', {
      moment:'one-hand', hands:'one', eyes:'glance', noise:'stage', momentBudget:1, act:true,
      home:'Podium → Kladblok', ...onStage([tap('#stagePad')]), goal:'#pad:not([hidden]) #padIn' }),
    J('lid-pad-samen', 'lid', 'weekly', 'phone', 'While leading or following: a line without leaving Samen (E81)', {
      moment:'one-hand', hands:'one', eyes:'glance', noise:'rehearsal', momentBudget:3, act:true,
      home:'Samen → Kladblok van vanavond (following goes on)', // Start leading first (each run stops leading again).
      ...onStage([{ ...stageMenu, pre:true }, tap('#samen[data-mode=start]', { pre:true, ifShown:true, wait:2500 }),
        // Samen's menu has the kladblok only once this page leads or follows: on a busy server the start
        // answers after the tap, and a tap before it opens the menu of a page that only watches.
        tap('#samen:is([data-mode=lead],[data-mode=follow],[data-mode=paused])'), menu('^Kladblok van vanavond')]),
      // A run leaves this member leading from a page that is gone; the next run (another width, a retry) must start anew.
      cleanup: stopLeading,
      goal:'#pad:not([hidden]) #padIn' }),
    J('lid-pad-loose', 'lid', 'monthly', 'phone', 'A jam outside the agenda: jot a line on a loose evening (E81)', {
      moment:'one-hand', hands:'one', eyes:'glance', noise:'rehearsal', momentBudget:3, act:true,
      home:'account menu → Kladblok: a Losse avond of today, Bij een afspraak zetten later', steps:[...who, menu('^Kladblok')],
      goal:{ sel:'#pad:not([hidden]) .padEv', t:'Losse avond' } }),
    J('lid-pad-read', 'lid', 'weekly', 'phone', 'The day after: read back what we wrote down that evening (E81)', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:3,
      home:'Agenda → Geweest → the evening: Bandkladblok and Mijn kladblok', steps:[...sessions, lastEvening],
      goal:'#vAfspraak.active [data-b=kladblok] .padCard' }),
    J('lid-stage-letters', 'lid', 'monthly', 'phone', 'Enlarge the sheet from the music stand', {
      moment:'one-hand', hands:'one', eyes:'chart', noise:'rehearsal', momentBudget:2,
      home:'Podium → Meer → Blad → Letters', ...onStage([stageMenu]), act:true, goal:'#stageBigger:not(:disabled)' }),
    J('lid-stage-donker', 'lid', 'weekly', 'phone', 'Read white on black immediately on a dark device', {
      moment:'hands-free', hands:'none', eyes:'chart', noise:'stage', momentBudget:0,
      home:'Podium follows the dark app theme', ...onStage([]), darkTheme:true, goal:'#stage[data-light=dark] .ak-page' }),
    // E31: a cue written with the pen on the dark stage reads light on black (its stored colour stays for print).
    J('lid-stage-ink-donker', 'lid', 'weekly', 'phone', 'Write a cue with the pen on Podium Donker and read it', {
      moment:'one-hand', hands:'one', eyes:'chart', noise:'stage', momentBudget:1,
      home:'Podium (dark) → draw on the sheet with the pen', ...onStage([stroke('#stage .ak-page:has(svg.ak-ink) .ak-ly:not(:empty)', { wait: 8000 })]), darkTheme:true,
      goal:'#stage[data-light=dark] svg.ak-ink path[data-id][style*="--ak-ink-"]' }),
    J('lid-stage-slot', 'lid', 'monthly', 'phone', 'Escape leaves the locked stage open', { stageCheck:'lock',
      moment:'one-hand', hands:'one', eyes:'glance', noise:'stage', momentBudget:1,
      home:'Podium → Vergrendelen, then Escape while locked',
      ...onStage([{...stageMenu, pre:true}, tap('#stageLockBtn',{pre:true}),
        {op:'press', key:'Escape', until:"return !stage.hidden && !stageLock.hidden"}]), goal:'#stageUnlock' }),
    J('lid-stage-run', 'lid', 'weekly', 'phone', 'Start the ready band recording from the stage in one tap', {
      moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 1,
      home: 'Setlijst → Podium → play on the compact source control',
      steps: [...nextSet, tap('.setl .lplay [data-a=playall]'), tap('#stageSrc:not([hidden]) [data-ss=play][data-on=false]')],
      trigger: {kind: 'open setlist', path: `/setlijsten/${c.demo.set}`, steps: [tap('.setl .lplay [data-a=playall]'), tap('#stageSrc:not([hidden]) [data-ss=play][data-on=false]')]},
      stageCheck:'playback', goal:'#stageSrc:not([hidden]) [data-ss=play][data-on=true]' }),
    J('lid-listen-run', 'lid', 'weekly', 'phone', 'Listen to the set with my mix and the performance key', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1,
      home: 'Setlijst → Luisteren → Toon en mix in the mini player',
      steps: [...nextSet, tap('.setl .lplay [data-a=listen]')],
      trigger: {kind: 'open setlist', path: `/setlijsten/${c.demo.set}`, steps: [tap('.setl .lplay [data-a=listen]')]},
      goal: '#recMini [data-pitch]:not([hidden])' }),
    J('lid-stage-key', 'lid', 'monthly', 'desk', 'See the sounding set key on stage before starting the song', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'rehearsal', momentBudget: 4,
      home: 'Setlijst → Podium → first chord', steps: [...nextSet, tap('.setl .lplay [data-a=playall]')],
      trigger: {kind: 'open setlist', path: `/setlijsten/${c.demo.set}`, steps: [tap('.setl .lplay [data-a=playall]')]},
      goal: '#stage .ak-c' }),
    J('lid-setkey', 'lid', 'weekly', 'phone', 'What do we play at the gig, in which key? (U62)', { gigDay: true, moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Setlijst → the running order',
      steps: [...nextSet], alts: [[straksSet]], goal: '#lItems li[data-i] .key' }),
    // Wide: −½ / +½ sit inline in the read row; phone: the key chip opens the row on the step.
    J('lid-setgigkey', 'lid', 'weekly', 'phone', 'Move a song half a tone for this gig (U62)', { gigDay: true, moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Setlijst → −½ / +½ in the row (phone: tap the key)', act: true,
      steps: [...nextSet, tap('#lItems li[data-i] [data-a=keyopen]', { vp: 390 })],
      alts: [[straksSet, tap('#lItems li[data-i] [data-a=keyopen]', { vp: 390 })]], goal: '#lItems li[data-i] .ktr [data-a=up],#lItems li.open .led [data-a=up]' }),
    // E51: a lid's and an invaller's third bar slot is Oefenen (Automatisch), so Oefenen is one tap at 390; someone who
    // mostly opens the Scene gets the Scene there instead, and anyone can swap with one tap under Meer (lid-bar-swap).
    // U99b: the ring counts my own ticks ("Jij: 2 van 7 afgevinkt"); *Klaar* is the song status only, the band's readiness lives on Band → Overzicht.
    J('lid-ready', 'lid', 'daily', 'phone', 'How far am I for the next gig? (U62)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Oefenen → the ring "Jij: … afgevinkt" beside Oefenronde',
      steps: [nav('oefenen')], goal: '#prReady .prRingN' }),
    J('lid-playalong', 'lid', 'weekly', 'desk', 'Play along with a song (Meespelen)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Song → Meespelen', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: '[data-play]' }),
    // K77: practising at home, the instrument on the lap and the phone on the stand: one coarse tap on the
    // section's name on the sheet repeats it from its start, a second tap plays on; or one pedal press.
    // J40: with Meespelen open and not yet playing, that first tap on the name also starts it (the reference
    // take of Zomerregen, as Afspelen would pick it): Meespelen, then the name.
    // While playing, repeating is one press. From home the musician still
    // has to find the song and start Meespelen. Count that setup in full.
    J('lid-repeat-section', 'lid', 'daily', 'phone', 'Repeat the bridge while playing along, hands on the instrument (K77)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1,
      home: 'Song → Meespelen playing → the section name on the sheet (or the pedal, R)', prep: c.sheetShown,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), tap('#sLinks [data-play]'), tap('#pages [data-seq] .ak-sh')], goal: '#pages .ak-b.ak-rep',
      trigger: { kind: 'the song page (Meespelen, then the name)', path: `/liedjes/${c.ids.zomerregen}`, steps: [tap('#sLinks [data-play]'), tap('#pages [data-seq] .ak-sh')] } }),
    // After selecting the song, the player explicitly opens the dock and starts sound. Never autoplay on opening a chart.
    J('lid-return-mix', 'lid', 'weekly', 'phone', 'Resume a song with the same backing mix and practice speed', {
      moment:'one-hand', hands:'one', eyes:'screen', noise:'rehearsal', momentBudget:2,
      home:'Song → Meespelen → Afspelen', prep:c.sheetShown, act:true,
      steps:[...songs,T('Zomerregen',{sel:'[data-k]'}),tap('#sLinks [data-play]')],
      trigger:{kind:'open song',path:`/liedjes/${c.ids.zomerregen}`,steps:[tap('#sLinks [data-play]')]},
      goal:'#dkPlay' }),
    // The singer adjusts pitch against the sounding reference. The three taps on the open chart include starting that take.
    J('lid-toonmix', 'lid', 'weekly', 'phone', 'Adjust the key while practising with a reference take', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 3,
      home: 'Song → Meespelen → Afspelen → Toon en mix', prep: c.sheetShown,
      steps: [...songs, T('Zomerregen', {sel:'[data-k]'}), tap('#sLinks [data-play]'), tap('#dkPlay'), tap('#dkPrac [data-pitch]')],
      trigger: {kind:'open song', path:`/liedjes/${c.ids.zomerregen}`, steps:[tap('#sLinks [data-play]'), tap('#dkPlay'), tap('#dkPrac [data-pitch]')]},
      goal:'#pitchDialog [data-key-step="-1"]' }),
    J('lid-transpose', 'lid', 'weekly', 'phone', 'See a song half a tone lower', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Song → −½', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: '#sDn' }),
    // The reader chooses the song first. Opmaak opens on the device controls, then one tap enlarges the sheet.
    J('lid-opmaak-letters', 'lid', 'weekly', 'phone', 'Enlarge the chart on this device', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 2, home: 'Song → Opmaak → Letters +', act: true,
      steps: [...songs, T('Zomerregen', {sel:'[data-k]'}), ...opmaak], goal: '#pLpScreen [data-pstep=stageScale][data-d="1"]',
      trigger: {kind: 'open song', path: `/liedjes/${c.ids.zomerregen}`, steps: [...opmaak]} }),
    // The arranger must choose the song tab to change shared diagrams. Device scale remains the safe reading default.
    J('lid-chordsize', 'lid', 'monthly', 'desk', 'Make a song\'s grip diagrams smaller so it fits on fewer pages', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Opmaak → Voor de band → Diagrammen', act: true,
      // The act is the − of Diagrammen itself (counted once, as act: J40; it was tapped and then counted again).
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ...opmaak, tap('#pTabSong')], goal: '#pLayBar [data-lg=chords] [data-ly=chords][data-d="-1"]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [...opmaak, tap('#pTabSong')] } }),
    J('lid-take', 'lid', 'weekly', 'desk', "Find last rehearsal's take of a song", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Opnames → Liedjes (or the song\'s Bronnen)',
      act: true, prep: c.unheard, steps: [nav('opnames')], alts: [[newRec]], goal: see('Zomerregen', { in: '.view.active' }) }),
    // J40: the row's "2 takes" in Liedjes opens the song with its takes in Bronnen.
    J('lid-take-song', 'lid', 'weekly', 'desk', "Hear the band's take from the song page", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Song → Bronnen (Liedjes: the row\'s takes open it)',
      steps: [...songs, tap(rowTakes(c.ids.zomerregen))], alts: [[...songs, T('Zomerregen', { sel: '[data-k]' }), tap('#sRecBtn')]], goal: '#sRecs li.sr-t a.sr-o' }),
    // P56: the room around the sheet on this tablet, from the song page.
    J('lid-screenmargin', 'lid', 'monthly', 'desk', 'Give the sheet more room from the tablet edge (P56)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Opmaak → Dit scherm → Rand', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ...opmaak], goal: '#pLayBar [data-ps=screenMargin][data-v=wide]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [...opmaak] } }),
    J('lid-hidesolos', 'lid', 'monthly', 'desk', 'Hide a solo\'s tab on my sheet and keep my riff (K81)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Song → Opmaak → Dit scherm → Solonoten', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ...opmaak], goal: '#pLayBar [data-ps=hideSolos][data-v=true]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [...opmaak] } }),
    // U90: from a take back to step 3 (Oefenen): its song on my own werklijst, a visible action on the take page.
    // On a phone Opnames can be under Meer. A listener deciding about a
    // take wants the action on that take. A month search starts one level
    // earlier in the library. Keep both home routes and distinct triggers.
    J('lid-take-werklijst', 'lid', 'weekly', 'phone', "Put a take's song on my werklijst", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'The take → Op mijn werklijst (U90)', act: true,
      // J40a under K27: the song's takes pane in Opnames has Werklijst in its head.
      steps: songTakes(), alts: [[...songTakes(), takePage]],
      goal: '#rSongPane .rsp-work, #rnBody [data-a=practiceTake]', trigger: { kind: 'the take page (already open)', path: `/opnames/${c.take}`, steps: [] } }),
    // U97b: the next rehearsal starts from last time; a carried item shows the notes written under it, folded.
    J('lid-vorige-keer', 'lid', 'weekly', 'phone', 'What did we note last time about this item?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'The next rehearsal\'s agenda → the carried item → Vorige keer (U97b)',
      steps: [nav('vandaag'), tap('#tStraks a.tmain'), tap('.view.active details.rprev summary')], goal: see('brug te snel', { in: 'details.rprev[open]' }),
      trigger: { kind: 'the next rehearsal (already open)', path: `/repetitie/${c.demo.rehearsal}`, steps: [tap('.view.active details.rprev summary')] } }),
    J('lid-session', 'lid', 'weekly', 'desk', 'Listen back to the last rehearsal', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'the evening (the afspraak on Erna; I09): Vandaag → Net geweest for three days, else Agenda → Geweest', act: true,
      prep: c.unheard, steps: [...sessions, lastEvening], alts: [[newRec], [nav('vandaag'), tap('#tNight')]], goal: '#vAfspraak .af-strook .sk-b[data-strook-play],.view.active #rPlay,.view.active [data-a=cplay],#recMini:not([hidden]) [data-m=play]',
      trigger: { kind: 'bell (a reply on the recording)', path: '/liedjes', steps: [tap('#noticeBtn'), T('reageerde', { in: '#insp' })] } }),
    J('lid-chat-news', 'lid', 'daily', 'phone', 'Read the new messages in the band chat (U50)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Vandaag → Kanaal (sender, first line, n nieuwe berichten in Algemeen)',
      prep: c.unread, steps: [nav('vandaag'), T('nieuwe? berichte?n? in Algemeen', { in: '.view.active' })], goal: { t: 'Wie neemt de versterker mee', in: '.view.active', sel: 'p,div,span' } }),
    // Overleg lands on the Inbox (U99c): Algemeen is one of its rows, at both widths.
    J('lid-chat', 'lid', 'daily', 'phone', 'Read and answer the band chat', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Overleg → Algemeen',
      steps: [nav('overleg'), T('^Algemeen$', { in: '#talkIndex', sel: 'b' })], goal: 'textarea' }),
    // J08 (DESIGN §10 Attachments): after the rehearsal a member sends a photo and a voice message in the
    // band chat instead of the group app. The photo button sits in the composer; the act is the pick.
    J('lid-foto-in-gesprek', 'lid', 'weekly', 'phone', 'Send a photo or a voice message in the band chat after the rehearsal (J08)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 3, home: 'Overleg → Algemeen → the photo button or the microphone in the composer', act: true,
      steps: [nav('overleg'), T('^Algemeen$', { in: '#talkIndex', sel: 'b' }), tap('.cvf [data-a=attmenu]', { vp: 390, opener: true })], goal: '.cvf [data-a=attpic], .pop [role=menuitem]' }), // S48: on a phone the photo sits under +
    // Hernoemen and Archiveren sit in the channel's ⋯ (U83), out of the way of reading and writing.
    J('lid-channel-rename', 'lid', 'rare', 'desk', 'Rename a channel (U83)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Overleg → the channel → ⋯ → Hernoemen (Overleg lands on the Inbox, U99c)', act: true,
      steps: [nav('overleg'), T('^Algemeen$', { in: '#talkIndex', sel: 'b' }), tap('[data-a=chmore]'), menu('Hernoemen')], goal: '.tkask input' }),
    // K51: a Mededeling for the band (one per day) reaches everyone, also who muted the channel; Stil on a channel's header.
    J('lid-announce', 'lid', 'monthly', 'phone', 'Tell the whole band now ("repetitie gaat niet door, zaal lek")', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Overleg → Algemeen → Mededeling → send', act: true,
      steps: [nav('overleg'), T('^Algemeen$', { in: '#talkIndex', sel: 'b' }), tap('.cvf [data-a=announce]')], goal: '.cvf.ann .cvsend' }),
    J('lid-mute-channel', 'lid', 'rare', 'desk', 'Silence a noisy channel; @mentions and Mededelingen still reach me', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Overleg → the channel → Meldingen → Stil or Ook vermeldingen stil (per band: Ik → Instellingen → Meldingen instellen → Bandgesprekken stil)', act: true,
      steps: [nav('overleg'), T('^Algemeen$', { in: '#talkIndex', sel: 'b' }), tap('#tMute')], goal: { t: '^Stil', in: '.pop', sel: '[role=menuitem]' } }),
    // S82 (G25 B2): listening back to Thursday's take on a phone, a lid marks "deze 2e stem hier": the composer under the
    // take's lane is there on arrival, labelled with the playhead time, with Van and Tot for a stretch.
    J('lid-take-comment', 'lid', 'weekly', 'phone', 'Say something about a stretch of a take while it plays ("deze 2e stem hier")', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 3,
      home: 'The take → the composer under its lane (Opmerking bij 1:12…, Van and Tot)',
      steps: [...songTakes(), takePage], goal: '#rCf > form.rcbar textarea[placeholder^="Opmerking bij"]',
      trigger: { kind: 'the take page (already open)', path: `/opnames/${c.take}`, steps: [] } }),
    // W25 (G25 B3): from Opnames or the song to a take's composer in two taps (3 to 4 before). In Opnames the song's
    // row, then the take row itself (its play button only plays). Playing along on the song page (the dock open, a
    // step before the moment): Takes ▾ beside the dock's source chip, then a take; it loads in the dock with its lane
    // and composer, beside the sheet.
    // W37 (A1 4C): R1 writes a long remark under Thursday's take, the page reloads (a tap on a notice, a closed
    // tab, the phone's memory); back on the take the remark is still in the composer, with nothing to redo.
    J('lid-lange-opmerking-bewaard', 'lid', 'weekly', 'phone', 'Come back to a long take remark after a reload: it is still in the composer', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 3,
      home: 'The take → the composer under its lane, the remark still in it',
      prep: c.longTake, cleanup: c.dropTakeDrafts,
      steps: [...songTakes(), takePage], goal: { sel: '#rCf > form.rcbar textarea', t: 'grondtoon hangen' },
      trigger: { kind: 'the take page, reopened', path: `/opnames/${c.take}`, steps: [] } }),
    J('lid-take-openen', 'lid', 'weekly', 'phone', 'Open a take to comment on it, from Opnames or while playing along with the song (G25 B3)', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 2,
      home: 'Opnames → the song → the take row (playing along: Takes ▾ in the dock → the take)', start: '/opnames', maxTaps: 2,
      steps: [takeSong(), takeRow], goal: '#rCf > form.rcbar textarea, #dkLanes .rcfs > form.rcbar textarea',
      trigger: { kind: 'playing along on the song page', path: `/liedjes/${c.ids.zomerregen}`, maxTaps: 2, steps: [tap('#sLinks [data-play]', { pre: true }), tap('#dkTakes'), tap('#dkTake .dk-take')] } }),
    J('lid-missed', 'lid', 'weekly', 'phone', 'What changed since I was last here?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Wat heb ik gemist?',
      steps: [nav('vandaag')], goal: '#jdCatchup .jdrow, #jdCatchup p' }),
    J('lid-missed-topic', 'lid', 'weekly', 'phone', 'Find the new discussion of a song I play without a mention', {
      moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:2, home:'Vandaag → Wat heb ik gemist? → onderwerp',
      prep:c.missedTopic, steps:[tap(`#jdCatchup [data-news=topic][href="/overleg/onderwerpen?onderwerp=${c.songTopic}"]`)],
      goal:{ in:'#inspB', sel:'.cvm', t:'Wie geeft het teken voor het slot' } }),
    J('lid-missed-take', 'lid', 'weekly', 'phone', 'Open the new take at the exact place in its evening', {
      moment:'one-hand', hands:'one', eyes:'screen', noise:'rehearsal', momentBudget:1, home:'Vandaag → Wat heb ik gemist? → nieuwe take',
      prep:c.newTake, steps:[tap(`#jdCatchup [data-news=recording][href$="take=${c.take}"]`)],
      goal:`#vAfspraak .af-strook .sk-b.sk-on[data-strook-play="take:${c.take}"]` }),
    // W31 (A1 3D, F8): back from a week away (R2), the lid opens Vandaag. Sinds je laatste keer lists the song they
    // practised that changed since, and one tap on Wat is er anders marks the changed line in place. Red on master
    // (no such row): chart changes showed nowhere.
    J('lid-terug-na-week', 'lid', 'weekly', 'phone', 'Back from a week away: what changed in a song I play since I last played it', {
      moment:'glance', hands:'one', eyes:'screen', noise:'ambient', momentBudget:1, budget:1, home:'Vandaag → Sinds je laatste keer → the song → Wat is er anders',
      prep:c.backFromWeek, steps:[tap(`#jdCatchup [data-since-song="${c.backSong}"] [data-diff]`)],
      goal:`#jdCatchup [data-since-song="${c.backSong}"] .jddiff:not([hidden]) .hdiff .d-chg` }),
    J('lid-wrapup', 'lid', 'weekly', 'desk', 'Wrap up the rehearsal: rate the takes', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Afronden; the session page\'s Afronden checklist (U56 #15)', act: true,
      // J40: Vandaag's Afronden box (its home) leads to the takes, without Meer on a phone.
      steps: [...sessions, lastEvening], alts: [[tap('#jdWrapUp [data-task=takes]')], [tap('#jdWrapUp .snLatest')]], goal: '.view.active [data-judge-night], .view.active [data-judge-key]' }),
    // K19: after the rehearsal its open agenda points move to the next confirmed rehearsal (never a proposal);
    // the session page's Samenvatting is open for a past rehearsal.
    J('lid-carry', 'lid', 'weekly', 'phone', "Move last rehearsal's open agenda points to the next one (K19)", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Agenda → Geweest → the rehearsal (its Erna) → Afronden → Naar volgende repetitie', act: true,
      // J40: Vandaag's Afronden row leads there too; the Afronden list may carry the open points itself.
      steps: [...sessions, lastEvening], alts: [[tap('#jdWrapUp [data-task=notities]')], [tap('#jdWrapUp .snLatest')]], goal: '#vAfspraak.active #rnCheck [data-check-carry]',
      trigger: { kind: 'the session page (already open)', path: `/repetitie/${c.demo.last}`, steps: [] } }),
    J('lid-wrapup-check', 'lid', 'weekly', 'phone', 'What is left to do for this session?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Wat heb ik gemist? → opname (or Afronden) → the one Afronden list on Erna (U56 #15, K27 step 2)',
      prep: c.unheard, steps: [newRec], alts: [[tap('#jdWrapUp .snLatest')], [...sessions, lastEvening]], goal: '#vAfspraak [data-b=afronden] #rnCheck:not([hidden]) li' }),
    J('lid-werklijst-erna','lid','weekly','phone','Add a song we just rehearsed to my work list', {
      moment:'desk',hands:'one',eyes:'screen',noise:'quiet',momentBudget:3,act:true,
      home:'Agenda → Geweest → Repetitie → Erna → Gespeeld → Werklijst',
      steps:[...sessions,lastEvening],alts:[[tap('#jdWrapUp .snLatest')]],
      goal:'#vAfspraak.active #rnPlayed [data-practice]',
      trigger:{kind:'reviewing the rehearsal',path:`/afspraak/${c.demo.last}?fase=erna`,steps:[]} }),
    J('lid-lately', 'lid', 'weekly', 'phone', 'What did we do lately?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Agenda → Geweest: every evening newest first by month, with what was captured (K27, 20 Dec)',
      steps: sessions, goal: '#gw .snPast .snLine' }),
    // K27 journey F: a band that never records finds its past in 2 taps at 390: every evening is a normal row.
    J('stil-past', 'lid', 'weekly', 'phone', 'A band that never records: what did we play and pay last time?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, budget: 2,
      home: 'Agenda → Geweest: the evening row with Gespeeld and costs, also without a recording (K27, 20 Dec)',
      steps: sessions, goal: '#gw .snPast .snLine:not(.has-wave)' }),
    // K27: a studio day is an appointment: planned like a rehearsal, afterwards its Erna shows the mixes and stems.
    J('leider-rehearsal-repeat', 'leider', 'rare', 'desk', 'Plan a month of weekly rehearsals', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, act: true,
      home: 'Agenda → Maand → the day → Plannen → Elke week',
      steps: [...month, tap('.plgrid .pday:not(.past):not(.out) .dn'), T('Plannen', { in: '#inspB', sel: 'button' }), tap('#plForm [name=repeat]')], goal: '#plForm .plpreview time' }),
    J('lid-availability-range', 'lid', 'monthly', 'phone', 'Zes weken invullen · free every Tuesday evening', {
      moment: 'desk', hands: 'one', eyes: 'screen', noise: 'quiet', budget: 6, momentBudget: 6, act: true,
      home: 'Agenda → Maand → Meerdere dagen → Voorbeeld',
      steps: [...month, tap('#plHead [data-a=range]'), tap('.plrange [data-weekday="2"]'), tap('.plrange [data-preview]')],
      goal: '.plrange:has(li:nth-child(6)) [data-save]:enabled' }),
    J('lid-weekly-answer', 'lid', 'rare', 'phone', 'Set my usual rehearsal availability for this weekday', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 5, act: true,
      home: 'Agenda → Maand → the day → Vast antwoord',
      steps: [...month, tap('.plgrid .pday:not(.past):not(.out) .dn'), tap('#inspB .plpart[data-part=avond] .plweekly summary')], goal: '#inspB .plweekly [data-weekly=kan]' }),
    J('lid-studio-plan', 'lid', 'rare', 'desk', 'Plan a studio day (who comes, costs, invaller)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, act: true,
      home: 'Agenda → Maand → the day → Plannen → Studiodag (K27, 20 Dec)',
      steps: [...month, tap('.plgrid .pday:not(.past):not(.out) .dn'), T('Plannen', { in: '#inspB', sel: 'button' })], goal: '#plForm [data-kind=studio]' }),
    J('lid-studio-mixes', 'lid', 'monthly', 'phone', 'After the studio day: hear its mixes and stems', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 4, act: true,
      home: 'Agenda → Geweest → the studio day → Erna: the studio card (K27, 20 Dec)',
      steps: [...sessions, tap(`#gw .snPast a.snLine[href*="/afspraak/${c.studio}"]`)], goal: '#vAfspraak [data-b=studio] [data-studio-play]' }),
    // S96 B4 (leader 23 Dec: members and invallers may link): a jam recorded that evening without an afspraak belongs with the studio day.
    J('lid-losse-opname-koppelen', 'lid', 'monthly', 'phone', 'This recording from that evening belongs with the afspraak of that day: put it there', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 5, act: true,
      home: 'Agenda → Geweest → the Losse opname → Bij een afspraak zetten → the afspraak (S96 B4)', prep: c.looseJam,
      steps: [...sessions, tap('#gw .snPast .snLoose a.snLine[href*="/afspraak/los/"]'), tap('#vAfspraak [data-los=merge]'), sheetItem('Studio Noord')], goal: '#vAfspraak .afmerged [data-unmerge]' }),
    // K27 moment 1 and 5: "how did the bridge sound on Thursday": the evening as a strip, a tap on the block plays it.
    J('lid-evening-strip', 'lid', 'weekly', 'phone', 'Hear one song of last rehearsal from its evening strip (K27)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Vandaag → Wat heb ik gemist? → opname → the song\'s block in the avondstrook (one tap plays it)', act: true,
      prep: c.unheard, steps: [newRec], alts: [[...sessions, lastEvening]], goal: '#vAfspraak .af-strook .sk-b[data-strook-play]' }),
    J('lid-new-take', 'lid', 'weekly', 'phone', 'What is new to hear, and play it in place', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Opnames → Liedjes: the song with a new dot → its takes with waveform and rating (U56 #13, K27)',
      prep: c.unheard, steps: songTakes(), alts: [[newRec]],
      // In place: a take line's play, or the newest recording's own player on its night page (Gemist).
      goal: '.sRecs .sr-t .rl-play,.view.active #rPlay,.view.active [data-a=cplay],#vAfspraak .af-strook .sk-b.sk-on' }),
    // S97 P1 (row 1): Bram (R2), weekly on the sofa, one hand: a bandmate shared takes. Vandaag is where every
    // recurring moment starts; Gemist already lists the shared take once (UX §4ad, "a published take appears
    // once"), so its row plays it in two taps. Measured red-first at e69675b52: green on master, no second tile.
    J('lid-nieuwe-takes', 'lid', 'weekly', 'phone', 'Hear the takes a bandmate just shared, from Vandaag (S97)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, budget: 2,
      home: 'Vandaag → Gemist: the take\'s row → it plays on the evening strip', act: true, prep: c.unheard,
      steps: [newRec], alts: [[tap('#tGemist'), newRec]],
      goal: '.view.active #rPlay,#vAfspraak .af-strook .sk-b[data-strook-play]' }),
    // On a phone use the song row or the library. One tap on the latest waveform plays it on the already open roll.
    J('lid-take-timing','lid','weekly','phone','Play the newest take with its own sheet from the song roll',{
      moment:'one-hand',hands:'one',eyes:'glance',noise:'quiet',momentBudget:2,
      home:'Opnames → Liedjes → Meespelen met nieuwste take → play', act:true,
      steps:[...songTakes(),tap('#rSongPane [data-newest-along]')],
      trigger:{kind:'on the open take roll',path:`/opnames/liedje/${c.ids.zomerregen}`,steps:[tap('#rSongPane [data-newest-along]')]},
      goal:'#recNow #dkPlay' }),
    J('lid-take-beter', 'lid', 'weekly', 'desk', 'See and hear our latest performance alongside the band reference', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Opnames → Liedjes → De takenrol', act: true,
      steps: songTakes(), alts: [[...songs, tap(rowTakes(c.ids.zomerregen))]],
      trigger: { kind: 'listening to the takes for this song', path: `/opnames/liedje/${c.ids.zomerregen}`, steps: [] },
      goal: ':is(.view.active #rSongPane,#sRecs) .roll-track button[data-latest]' }),
    // K27, moment 3 (desk): "that good take from October": one search with the month lands on the song's growth line, the take of that month chosen.
    // The phone adds Meer to reach Opnames. Inside the library the month is in the query and playing the selected take is explicit.
    J('lid-take-october', 'lid', 'weekly', 'desk', 'Find that good take from October (K27)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Opnames → search "zomerregen okt" → the growth line, the dot of that month chosen', act: true,
      steps: [nav('opnames'), type('#rlQ', `zomerregen ${c.takeMonth}`, { enter: true })], goal: '.view.active .gl-tip [data-gplay]',
      trigger: { kind: 'looking back through Opnames', path: '/opnames', steps: [type('#rlQ', `zomerregen ${c.takeMonth}`, { enter: true })] } }),
    // K27, moment 1 (glance, phone): a phone idea goes under a song from Jams en losse stukken, one tap from Opnames.
    J('lid-idea-to-song', 'lid', 'weekly', 'phone', 'Put my phone idea under a song (K27)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Opnames → Jams en losse stukken → Bij een liedje', act: true,
      steps: [nav('opnames'), tap('.view.active [data-oscope=loose]')], goal: `.view.active [data-lsong="${c.idea}"]` }),
    // K27, moment 4 (desk): a take ends 20 s early: from the take itself, ⋯ → Knip aanpassen (the uploader's).
    // From either list the owner first identifies the take. The row menu keeps editing distinct from listening.
    J('lid-fix-cut', 'lid', 'monthly', 'desk', 'Fix a take that ends 20 s early (K27)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Opnames → Liedjes → the song → the take\'s ⋯ → Knip aanpassen', act: true,
      steps: [...songTakes(), cutMenu], alts: [[...songs, tap(rowTakes(c.ids.zomerregen)), cutMenu]],
      goal: { t: '^Knip aanpassen', sel: '[role=menu] [role=menuitem]' },
      trigger: { kind: 'checking the song in Opnames', path: '/opnames', steps: [takeSong(), cutMenu] } }),
    // J69: after a rehearsal, the one who recorded opens the evening's whole recording to cut it into takes.
    // Opnames lists it on top under Hele opnames (what is still to cut first) with Opdelen; also the evening's
    // Erna (Agenda → Geweest → the evening) and Vandaag's Afronden lead there.
    J('lid-open-night', 'lid', 'weekly', 'phone', 'Open the night of a recording without playing it', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      // I09: an evening with an appointment has one page; its whole recording links De avond (Sessie stays for a loose evening).
      home: 'Opnames → Hele opnames → De avond', steps: [nav('opnames'), tap(`[data-whole="${c.wholeNew}"] a[href*="/afspraak/"]`)], goal: '#vAfspraak.active [data-b=takes]' }),
    J('lid-processing', 'lid', 'monthly', 'phone', 'Check processing after uploading a rehearsal', {
      moment: 'desk', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 5,
      home: 'Opnames → Hele opnames → opname → Verwerking', steps: [nav('opnames'), tap(`[data-wopen="${c.wholeNew}"]`), tap('#rJobs .rwork summary')], goal: '#rJobs li[data-kind=align]' }),
    J('lid-split-session', 'lid', 'weekly', 'phone', 'Cut last rehearsal\'s whole recording into takes (J69)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, budget: 3,
      home: 'Opnames → Hele opnames → Opdelen (also Agenda → Geweest → the evening → Opdelen)', act: true,
      steps: [nav('opnames')], goal: `.view.active [data-wedit="${c.wholeNew}"]` }),
    // J69: weeks later, fix a cut in a session from two months ago: the month in Opnames' search finds that evening.
    // The uploader locates a specific month, then checks the retained files and
    // permanent loss. Count the explicit confirmation without ever performing it.
    J('lid-process-session', 'lid', 'monthly', 'desk', 'Check whether I can remove the whole recording and keep its takes', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, act: true,
      home: 'Opnames → search name and month → Meer → Hele opname verwerken',
      steps: [nav('opnames'), type('#rlQ', `repetitie ${c.oldMonth}`, { enter: true }), ...reviewSource],
      trigger: { kind: 'reviewing the original recording after publishing its takes', path: `/opnames/${c.wholeOld}`, steps: reviewSource },
      goal: { t: '^Bron definitief wissen', sel: 'dialog.dlg[open]:has([aria-labelledby=keptTakes] [role=listitem]):has(strong) button[value=ok]:enabled' } }),
    J('lid-find-old-session', 'lid', 'monthly', 'desk', 'Find a session from two months ago to fix a cut (J69)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      home: 'Opnames → search the month ("okt") → Hele opnames → Bewerken', act: true,
      steps: [nav('opnames'), type('#rlQ', c.oldMonth, { enter: true })], goal: `.view.active [data-wedit="${c.wholeOld}"]` }),
    // J69 (leader, 20 Dec): a piece cut from a session that belongs to no song is a jam, kept by its name.
    J('lid-find-jam', 'lid', 'monthly', 'phone', 'Hear the jam we kept from that session (J69)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, budget: 3,
      home: 'Opnames → Jams en losse stukken → play (or search its name)', act: true,
      steps: [nav('opnames'), tap('.view.active [data-oscope=loose]')], goal: `.view.active [data-loose="${c.jam}"] [data-lplay]` }),
    // Overleg always lands on the Inbox (U99c), unread conversations on top; Vandaag's
    // Wie schreef me tile links to the same Inbox (U70).
    J('lid-wat-is-open', 'lid', 'weekly', 'phone', 'Find the open proposal waiting for my vote', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Overleg → Nog open',
      steps: [nav('overleg')], goal: '#inboxChords a[data-waiting]' }),
    J('lid-inbox', 'lid', 'daily', 'phone', 'Who wrote to me?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Overleg → Inbox', prep: c.unread,
      steps: [nav('overleg')], goal: '#talkIndex .jcard > a.tkix.unread:first-child' }),
    // U56 #12: the vote buttons sit on the proposal's row, so the vote is the last tap.
    J('lid-vote', 'lid', 'weekly', 'phone', 'Vote on an open proposal', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Overleg → Onderwerpen; Vandaag → Te doen', act: true,
      // Or in place on Vandaag: Beslissen carries Ja / Nee on the proposal's row.
      steps: [nav('overleg'), tap('#tTopics')], alts: [[nav('overleg'), tap('.tkback', { vp: 390 }), tap('#tTopics')], []], goal: { sel: '#bTalk [data-thread][data-vote],#jdDecide [data-vote] [data-v]' } }),
    // Kiezen (K38): one route. Heard a song on the radio, phone in one hand: Liedjes → + Liedje →
    // Voorstellen aan de band opens the form with the title focused (then the title and Voorstellen).
    // A link shared from another app (manifest share_target) opens the same form, filled in.
    J('lid-propose', 'lid', 'monthly', 'phone', 'Propose a song I just heard (one hand)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Liedjes → + Liedje → Voorstellen aan de band (also Zoeken, a shared link)',
      steps: [...songs, tap('#sAdd'), menu('Voorstellen aan de band')], alts: [[tap('#srchBtn'), type('#srch input', 'Maanlicht'), T('voorstellen', { in: '#srch', sel: '.sropt' })]],
      goal: 'dialog.kzdlg[open] [name=title]',
      trigger: { kind: 'a link shared from another app', path: `/liedjes?vtext=${encodeURIComponent('Maanlicht by De Nachtegaal https://example.com/maan')}`, steps: [] } }),
    // That evening at the desk: Vandaag's "Luister en stem" opens the song and starts the music; the
    // reactions sit under Luisteren on the song's Kiezen card (no Ja/Nee before listening).
    J('lid-react-listen', 'lid', 'weekly', 'desk', 'Listen to a proposed song, then react', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'the song (Suggestie, Kiezen card); Vandaag → Te doen links there', act: true,
      steps: [T('Luister en stem: Vlinder', { sel: 'a' })], alts: [[...songs, T('Vlinder', { sel: '[data-k]' })]],
      goal: '#sKiezen [data-kz-vote=ja]',
      trigger: { kind: 'Vandaag (already open)', path: '/vandaag', steps: [T('Luister en stem: Vlinder', { sel: 'a' })] } }),
    J('lid-change-deadline', 'lid', 'monthly', 'desk', 'Agree on a key or a set change before rehearsal', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Overleg → Onderwerpen → Voorstel met deadline',
      steps:[nav('overleg'),tap('#tTopics'),tap('#bTalk [data-new=change]')], alts:[[nav('overleg'),tap('.tkback',{vp:390}),tap('#tTopics'),tap('#bTalk [data-new=change]')]], goal:'.tkChange[open] [name=target]' }),
    J('lid-topic', 'lid', 'monthly', 'desk', 'Start a topic or proposal', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Overleg → Onderwerpen', act: true,
      steps: [nav('overleg'), tap('#tTopics')], alts: [[nav('overleg'), tap('.tkback', { vp: 390 }), tap('#tTopics')]], goal: '#bTalk [data-new=topic]' }),
    J('lid-agenda', 'lid', 'weekly', 'desk', 'See all my appointments', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Ik → Mijn agenda',
      steps: [...ik, ikSec('agenda', '^Mijn agenda')], alts: [[tap('#bandBtn'), menu('Mijn agenda: al je bands')], [nav('vandaag'), T('Mijn agenda', { sel: 'a' })]], goal: '.view.active .agWeek .agList li, .view.active .agWeek .aglchip' }),
    J('lid-ics', 'lid', 'rare', 'desk', 'Subscribe to my agenda in a calendar app', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Mijn agenda → In je eigen agenda', act: true,
      steps: [...ik, ikSec('agenda', '^Mijn agenda')], alts: [[tap('#bandBtn'), menu('Mijn agenda: al je bands')]], goal: { t: 'In je eigen agenda', sel: '#agFeed > summary' } }),
    // J36: the event's Kosten form, in Ik too, the evening optional (strings, a taxi: no event).
    J('lid-gigkosten','lid','monthly','phone','Book an expense after the show: on the band\'s own evening it goes into the band\'s Geld (I09)',{
      moment:'one-hand',hands:'one',eyes:'screen',noise:'ambient',momentBudget:2,
      home:'Afspraak → Erna → Kosten → Uitgave',start:`/afspraak/${c.demo.live}?fase=erna#afronden`,
      steps:[tap('#vAfspraak [data-b=afronden] [data-w=new]')],
      goal:'#vAfspraak [data-b=afronden] .wbwform[data-pot] [data-pot-only]',act:true}),
    J('lid-pot-kosten-check','lid','monthly','phone','Recognise a cost already booked at the gig',{
      moment:'one-hand',hands:'one',eyes:'screen',noise:'ambient',momentBudget:3,
      home:'Band → Pot → Kosten → Bij',start:'/band/pot',
      steps:[...(c.costYear===String(new Date().getFullYear())?[]:[pick('#potYear',c.costYear)]),
        tap('[data-p=new][data-kind=kosten]'),pick('#potForm [name=event]',String(c.demo.live))],
      goal:see('Huur microfoon',{sel:'#potForm [data-cost-note] li'})}),
    J('lid-wbw-add', 'lid', 'monthly', 'phone', 'Add a cost: I paid for strings and a cab', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: "Ik → Mijn geld → Uitgave toevoegen (evening optional; the event's Kosten too)", act: true,
      steps: [...ik, ikSec('wiebetaaldwat', '^Mijn geld')], goal: '#wbwAdd [data-w=new]' }),
    J('lid-me', 'lid', 'monthly', 'phone', 'Who am I here: my bands, roles, money, account (U43)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Ik → Overzicht',
      steps: [...ik], goal: '.ovband' }),
    J('lid-balance', 'lid', 'monthly', 'phone', 'Do I owe anyone? ("Alles verrekend" or jij krijgt / jij geeft per person, U67)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Ik → Mijn geld: per band, then per person (I09; Vandaag → Geld after a gig) (Ik Geld tile)',
      steps: [...ik, ikSec('wiebetaaldwat', '^Mijn geld')], alts: [[nav('vandaag'), tap('#tMoney')]], goal: '#wbwTotal' }),
    // U92: on a phone Band opens on a section list with a live line per tab, so the cash is on the landing.
    ...[
      ['lid-fund-en','en','lid','Money'],
      ['leider-fund-de','de','leider','Geld'],
    ].map(([id,lang,person,label]) => J(id, person, 'monthly', 'phone', `Read the band fund in ${lang}`, {
      moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:3,home:'Band → Pot',
      prep:async p=>p.send('Emulation.setUserAgentOverride',{userAgent:await p.ev('return navigator.userAgent'),acceptLanguage:lang}),
      cleanup:async p=>p.send('Emulation.setUserAgentOverride',{userAgent:''}),
      steps:[nav('band'),T('^'+label,{sel:'#bTabs [data-tab=pot],#bSecs [data-tab=pot]'})],
      goal:{sel:`#bPot .pothead h3:lang(${lang})`, t:'^'+label+'$'} })),
    J('lid-pot-glance', 'lid', 'weekly', 'phone', "How much is in the band's pot? (U92)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Band → the Pot row of the section list (phone), Band → Pot (desk)',
      steps: [nav('band'), T('^Geld', { sel: '[data-tab=pot]', vp: 1440 })], goal: see('in kas', { in: '.view.active', sel: 'li' }) }),
    J('lid-pot', 'lid', 'monthly', 'desk', "How is the band's money split?", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Geld',
      steps: [nav('band'), T('^Geld', { sel: '[data-tab=pot]' })], goal: '#potBal .potbal li[data-m]:not([data-m="0"])' }),
    // J53-6 De mengtafel: Wie krijgt wat as a desk, a centre-zero fader per member beside the amount in words, De pot a VU meter.
    // The treasurer or leader after a gig sees who is behind (a fader below 0) and taps that channel for their lines and Verrekend;
    // a member on the phone checks whether they still owe.
    J('leider-pot-behind', 'leider', 'monthly', 'desk', 'After a gig: who is behind with the pot, and why? (De mengtafel, J53-6)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Pot → Wie krijgt wat → tap the channel below 0 (Alleen <naam>, Verrekend ready)',
      steps: [nav('band'), T('^Geld', { sel: '[data-tab=pot]' }), tap('#potBal .potmix li[data-m] .pmbtn:has(svg.pmfader.neg)')], goal: '#potRegels .potwho [data-kind=verrekend]' }),
    // E52 Verrekenen: after a gig the regelaar settles the running balance (gage, costs, the band's own outings) in the
    // fewest transfers or lets it run on; each receiver marks Betaald. No payment link.
    J('leider-afrekenen', 'leider', 'monthly', 'desk', 'After a gig: who pays whom to settle up, or let it run on? (Verrekenen, E52)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Band → Geld → Verrekenen (the fewest transfers, Zo verrekenen or Laat doorlopen)',
      steps: [nav('band'), T('^Geld', { sel: '[data-tab=pot]' }), tap('#potSettleGo')], goal: '#potSuggest li' }),
    J('lid-pot-owe', 'lid', 'monthly', 'phone', 'Do I still owe the band money? (De mengtafel, J53-6)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Band → Pot → Wie krijgt wat (my channel)',
      steps: [nav('band'), T('^Geld', { sel: '[data-tab=pot]' })], goal: '#potBal .potmix li[data-m] .pmtxt' }),
    J('lid-notify', 'lid', 'rare', 'phone', 'What reaches me where: kinds × this device and e-mail (U67)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Meldingen instellen → Wat komt waar',
      steps: inst('meldingen'), goal: '#ntGrid',
      trigger: { kind: 'bell', path: '/liedjes', steps: [tap('#noticeBtn'), tap('#ntSettings')] } }),
    J('lid-push', 'lid', 'rare', 'phone', 'Turn on notifications on this phone', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, maxTaps: 3, home: 'avatar → Overal → Meldingen instellen (Aanzetten in the grid)', act: true,
      steps: inst('meldingen'), goal: '#ntGrid [data-ntgo]' }),
    J('lid-mail', 'lid', 'rare', 'desk', 'Get notices by e-mail', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Meldingen instellen → Per e-mail',
      noPath: 'e-mail is off on this server (no relay configured), so the group is absent' }),
    // W27 (S97 §1 row 14, §4; A1 F10): R3 turns the e-mail notices down on a phone, once a month, without
    // more noise than WhatsApp. They act on every device, so they live under Overal, not Dit apparaat.
    // The server has a relay for this journey only (the e-mail column appears in Wat komt waar).
    J('lid-mail-meldingen', 'lid', 'monthly', 'phone', 'Turn my e-mail notices down on a phone: which kinds reach me by e-mail, on every device', { who: 'R3', moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, budget: 3,
      home: 'avatar → Overal → Meldingen instellen → Wat komt waar (the e-mail column)', prep: c.mailNoticesOn, cleanup: c.mailFollowOff,
      steps: inst('meldingen'), goal: '#ntGrid [data-mailkind], #ntGrid thead a[href$="#aMail"]',
      trigger: { kind: 'bell', path: '/liedjes', steps: [tap('#noticeBtn'), tap('#ntSettings')] } }),
    J('lid-roles', 'lid', 'rare', 'desk', 'Change my roles (instruments)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Jij in {band}',
      steps: [...ik, tap('.ovpic')], goal: '[data-prole]' }),
    // E53: someone owed money (an invaller's fee, an advance) adds their own account number once; whoever owes them
    // then sees it under that transfer. The Pot's "Zet je rekeningnummer erbij" links straight to the row.
    J('lid-rekeningnummer', 'lid', 'rare', 'desk', 'Add my account number so whoever owes me can transfer it (E53)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Jij in {band} → Rekeningnummer (or the Pot\'s ask under an open transfer)',
      steps: [...ik, tap('.ovpic')], goal: '#prIbanNr' }),
    J('lid-photo', 'lid', 'rare', 'phone', 'Change my photo', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Jij in {band}', act: true,
      steps: [...ik, tap('.ovpic')], goal: '[data-p=pick]' }),
    J('lid-account-veilig', 'lid', 'monthly', 'desk', 'See what is missing from my account and open its setting', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Ik → Overzicht → Je account', act: true,
      steps: [...ik], goal: '#ovAccount .tuneString[data-tuned=false]' }),
    J('lid-recovery', 'lid', 'rare', 'desk', 'Save my recovery code', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Account', act: true,
      steps: inst('account', 'phrase'), goal: '#generate' }),
    J('lid-passkey', 'lid', 'rare', 'desk', 'Sign in without this device (passkey or password)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Account',
      steps: inst('account', 'signin'), goal: '#aSignin' }),
    // J39: a second account (a new invite after a lost phone) folds into this one with everything of both.
    J('lid-link-accounts', 'lid', 'rare', 'phone', 'Join my second account to this one (lost phone, came back with a new invite)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Account → Accounts koppelen', act: true,
      steps: inst('account', 'link'), goal: '[data-b=linkUse]' }),
    // K54: a second way in. Akkoord asks right after joining and the evening before the first gig
    // (push and notice to /ik/account?tweede=1); the sheet's first way is the synced passkey.
    J('lid-second-way', 'lid', 'rare', 'phone', 'My first gig is tomorrow: can I still get in if my phone is lost?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'The sheet "Kom je er ook in als je telefoon kwijt is?" (after joining, the evening before the first gig, Vandaag → Inloggen zonder dit apparaat)', act: true,
      steps: inst('account', 'signin'), goal: '#aSignin, #secondWay .swway.first',
      trigger: { kind: 'push (the evening before the first gig)', path: '/ik/account?tweede=1', steps: [] } }),
    J('lid-weekly', 'lid', 'rare', 'phone', 'Choose what goes into my weekly overview', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Meldingen instellen', act: true,
      steps: inst('meldingen', 'pleinrust'), goal: '#plPrefs [name=band]' }),
    J('lid-otherdevice', 'lid', 'rare', 'phone', 'Sign in on another device', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Apparaten', act: true,
      steps: inst('apparaten'), goal: '[data-row=pair] [data-b=dev]' }),
    J('lid-approve-device', 'lid', 'rare', 'phone', 'I have a code on my other device. Where do I enter it?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Apparaten', act: true,
      steps: inst('apparaten'), goal: '[data-row=pair] [data-b=approve]' }),
    J('lid-export', 'lid', 'rare', 'desk', 'Download my data', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, maxTaps: 3, home: 'avatar → Account → Je gegevens', act: true,
      steps: inst('gegevens'), goal: '#aExport' }),
    J('lid-delete', 'lid', 'rare', 'desk', 'Delete my account', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Account → Je gegevens', act: true,
      steps: inst('gegevens'), goal: '#aDelete' }),
    J('lid-leave', 'lid', 'rare', 'desk', 'Leave the band (Vertrek)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Per band → Vertrekken (also my row in Leden)', act: true,
      steps: inst('vertrekken'), goal: '[data-leave]' }),
    // J57: a sax player sets the instrument once, from the one list grouped by family (per band; a new band starts from it).
    J('lid-instrument', 'lid', 'rare', 'phone', 'Set my instrument once: altsaxofoon, from every family (J57)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Overal → Grepen en akkoorden → Instrument', act: true,
      steps: inst('muziek', 'f-instrument'), goal: '.ikinst select[name=instrument]' }),
    // P0-30, asked once: the grips follow the fixed role; the row says so, a choice for this band can be dropped again.
    J('lid-instrument-follows', 'lid', 'rare', 'phone', 'Which instrument do my grips follow, and back to what I play', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Overal → Grepen en akkoorden → Instrument (volgt je vaste rol)',
      steps: inst('muziek', 'f-instrument'), goal: '#ikInstLine' }),
    J('lid-theme', 'lid', 'rare', 'phone', 'Switch to dark mode', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, maxTaps: 3, home: 'avatar → Overal → Weergave → Thema', act: true,
      steps: inst('weergave'), goal: '[data-row="f-theme"] [data-set=theme][data-v=dark]' }),
    J('lid-lefty', 'lid', 'rare', 'phone', 'Switch to left-handed grips', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, maxTaps: 3, home: 'avatar → Overal → Grepen en akkoorden → Hand', act: true,
      steps: inst('muziek'), goal: '[data-row="f-lefty"] [data-set=lefty][data-v=true]' }),
    J('lid-offline', 'lid', 'rare', 'phone', 'Keep the songs on this phone for offline', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Dit apparaat',
      steps: inst('dit-apparaat'), goal: '[data-row=offline]' }),
    // P58: the pen draws on the sheet with 0 taps (pen.mjs); switching that off, or the two-finger undo, is a rare setting.
    J('lid-pen', 'lid', 'rare', 'desk', 'Stop the pen drawing right away (Pen settings)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Weergave → Pen (once a pen touched this device)', act: true, prep: c.penSeen,
      steps: inst('weergave', 'f-penDraw'), goal: '[data-set=penDraw]' }),
    J('lid-video-zuinig', 'lid', 'rare', 'phone', 'Prefer smaller session videos on this phone', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Luisteren → Zuinig afspelen', act: true,
      steps: inst('luisteren', 'f-lowVideo'), goal: '[data-set=lowVideo][data-v=true]' }),
    J('lid-embed', 'lid', 'rare', 'desk', 'Stop embedded YouTube/Spotify players', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen', act: true,
      steps: inst('luisteren', 'f-embeds'), goal: '[data-set=embeds]' }),
    J('lid-spotify', 'lid', 'rare', 'desk', 'Link my Spotify account', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen', noPath: 'switched off on this server (an admin enables it in Beheer); the row is absent' }),
    J('lid-spotify-refused', 'lid', 'once', 'desk', 'See why Spotify refused my link and what to do next', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Ik → Instellingen → Spelers en diensten', noPath: 'needs Spotify switched on and a refusing account; covered by spotify.mjs (0 taps after the consent: the card names the reason beside Spotify-toegang vragen)' }),
    J('lid-spotify-playlist', 'lid', 'monthly', 'desk', 'Put a setlist in my Spotify, off my profile', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Setlijst → Meer → Naar Spotify', noPath: 'needs a linked Spotify, switched off on this server; covered by spotify.mjs (2 taps from the setlist: Meer, Naar Spotify, then Opslaan in Spotify)' }),
    J('passief-afspeellijst', 'lid', 'monthly', 'phone', 'Hear the set in the car from the playlist a bandmate shared, without linking my own Spotify', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Setlijst (the Spotify row under the title)', noPath: 'needs Spotify switched on and a bandmate who saved and shared the set; covered by spotify.mjs (1 tap from the set the group-app link opens: the playlist row, which opens Spotify)' }),
    J('lid-spotify-whole', 'lid', 'once', 'phone', 'Hear the whole song instead of a 30 s Spotify preview', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Meespelen (the 30 s note: Zet Hele nummers aan)', noPath: 'needs a linked Spotify, switched off on this server; covered by spotify.mjs (1 tap from the note, then Spotify\'s consent)' }),
    J('lid-spotify-device', 'lid', 'weekly', 'phone', 'Play the whole song on the room speaker, chosen from my phone (E40)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 2, home: 'Meespelen → Apparaat kiezen (opens by itself when nothing plays)', noPath: 'needs a linked Spotify with whole songs, switched off on this server; covered by spotify.mjs (2 taps: play, then the speaker in the list that opens; 1 more to move it while playing)' }),
    // Photos of the night on the public band page (DESIGN §6.6). The reach fixture has no shared
    // photos; publicphotos.mjs walks each path below in the browser.
    J('leider-photos-public', 'leider', 'monthly', 'phone', 'After a gig: put a few photos of the night on our band page', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'the night\'s album → Op de bandpagina (pick, Wie staat er herkenbaar op?, the tick, Openbaar zetten)', noPath: 'the reach fixture has no shared photos; covered by publicphotos.mjs (album → Op de bandpagina → pick → tick → Openbaar zetten)' }),
    J('lid-photo-takedown', 'lid', 'rare', 'phone', 'I am on a public photo and want it off the band page', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'the bell → the night\'s album → the photo → Haal van de bandpagina', noPath: 'the reach fixture has no public photos; covered by publicphotos.mjs (bell → album → photo → Haal van de bandpagina, 3 taps)' }),
    J('lid-photo-request', 'lid', 'rare', 'phone', 'Someone asked to take a photo down: decide', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'the bell → the night\'s album → Verzoek om weghalen → Weghalen or Laten staan', noPath: 'the reach fixture has no public photos; covered by publicphotos.mjs' }),
    // E41: the leader runs the set at rehearsal (or a member at home) with whole Spotify tracks for the songs the band has no take of.
    J('leider-set-spotify', 'leider', 'weekly', 'phone', 'Hear the whole set, with whole Spotify tracks where the band has no take (E41)', { moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 2, home: 'Setlijst → Luisteren → Band-takes, de rest via Spotify (the run plays on by itself)', noPath: 'needs a linked Spotify with whole songs, switched off on this server; covered by spotify.mjs (2 taps for the whole set at 390 and 1440: Luisteren, then the way; on Podium 1 tap per song once Spotify was started)' }),
    J('lid-meetikken', 'lid', 'rare', 'desk', 'Tap the first beats so the chord rows get bar lines (Meetikken)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Song → Meespelen → Meetikken, or Bewerken → Aanvullen → Meetikken', noPath: 'needs a source that plays (a take, a file or a link); covered by meetikken.mjs: from the song 3 taps at 1440 (Meespelen, source, Meetikken), 4 at 390 (Meer)' }),
    J('lid-addsong', 'lid', 'monthly', 'desk', 'Add a new song', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Liedjes → Liedje toevoegen', act: true,
      steps: [...songs], goal: '#sAdd' }),
    // Sunday at a desk. The answer is the reviewed sheet with words,
    // a matching chart and a playable link, before the irreversible save.
    J('lid-cover-zoeken','lid','monthly','desk','Review a cover with lyrics, chords and a playable link from one recording search',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:4,home:'Liedjes → Artiest – Titel → Zoek tekst, akkoorden en links → opname',
      afterOpen:coverLookup,steps:[...songs,...coverSearch],
      trigger:{kind:'Checking the repertoire for a new cover',path:'/liedjes',steps:coverSearch},
      goal:'#imReview:has(#imWords:checked):has(#imChoices input[data-slot=youtube]:checked) #imSheet .imPair b' }),
    // K84: Sunday at the desk, a cover with chords from one site and words from another: the preview says which chords to check.
    // A desk import requires a preview. The initial trip to Liedjes counts,
    // even though the monthly target fits once the musician is in the list.
    // After entering Liedjes, the importer chooses paste, enters the chart, then requests a preview before any shared save.
    J('lid-import-chordlist', 'lid', 'monthly', 'desk', 'Paste a chord list with its words and see which chords to check before saving (K84)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Liedjes → Liedje toevoegen → Plakken of bestand → Voorbeeld bekijken (unsure chords carry a ?)',
      steps: [...songs, tap('#sAdd'), menu('Plakken of bestand'), type('#imRaw', CHORDLIST), tap('#imShow')], goal: '#imSheet .imPair b.q',
      trigger: { kind: 'the Liedjes page (already open)', path: '/liedjes', steps: [tap('#sAdd'), menu('Plakken of bestand'), type('#imRaw', CHORDLIST), tap('#imShow')] } }),
    // P50: a kanttekening beside the chorus while looking at the sheet. Desk: the mouse over the
    // header shows "+ Kanttekening" in its margin (press, type: 2). Phone: the header's menu
    // (header, Kanttekening, type: 3). Count a separate Bewaren on both.
    // The target stays one hand action at rehearsal. Typing still interrupts
    // playing, as does choosing and adding a section to the werklijst below.
    // A rehearsal cue is written to the band chart. Count the text and explicit save as well as locating the section, even from the open sheet.
    // A new note starts as Alleen ik (P61 B, 22 Dec 2026): the band's cue is one tap more, Band.
    J('lid-kant', 'lid', 'weekly', 'phone', 'Put a kanttekening ("fuzz aan") beside the chorus on the sheet (P50)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 2, home: 'Song → the sheet: "+ Kanttekening" in the margin, or the section header', act: true, budget: 3,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), hover({ t: '^Refrein', sel: '#pages .ak-sh' }, { vp: 1440 }), tap('#kantPlus', { vp: 1440 }), T('^Refrein', { sel: '#pages .ak-sh', vp: 390 }), tap({ t: '^Kanttekening', in: '#secBar', sel: 'button' }, { vp: 390 }), tap('#kantBar [data-aud=band]'), type('#kantBar input', 'fuzz aan')], goal: '#kantBar button[type=submit]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [hover({ t: '^Refrein', sel: '#pages .ak-sh' }, { vp: 1440 }), tap('#kantPlus', { vp: 1440 }), T('^Refrein', { sel: '#pages .ak-sh', vp: 390 }), tap({ t: '^Kanttekening', in: '#secBar', sel: 'button' }, { vp: 390 }), tap('#kantBar [data-aud=band]'), type('#kantBar input', 'fuzz aan')] } }),
    // A header edits the arrangement only in Bewerken. On a phone the
    // text replaces the sheet, so tap the header row in the text itself.
    // After song selection the arranger deliberately enters edit mode. A single tap during reading must never rename a section.
    J('lid-section', 'lid', 'monthly', 'desk', 'Rename, repeat or move a section of a song from its header (P53)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, prep: c.sheetShown, home: 'Song → Bewerken: tap the section header', act: true,
      // J40: the panel's title is the name, edited in place (tap, type, Enter): the act. Herhalen and the moves are one tap in the same panel.
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), tap('#pEdit'), T('^Refrein', { sel: '#pages .ak-sh', vp:1440 }), tap({sel:'#src',sectionHead:'Refrein'},{vp:390})], goal: '#secBar .sb-nm[contenteditable]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [tap('#pEdit'), T('^Refrein', { sel: '#pages .ak-sh', vp:1440 }), tap({sel:'#src',sectionHead:'Refrein'},{vp:390})] } }),
    // From home select Liedjes and the chart, then from the chart choose a section,
    // review the private part and confirm. The chorus already has a note, so use a new verse.
    J('lid-section-work', 'lid', 'weekly', 'phone', 'Put one section of a song on my werklijst (U88)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Song → the sheet: tap the section header → Werklijst → Op werklijst', act: true,
      prep: c.sheetShown, steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), T('^Couplet 1', { sel: '#pages .ak-sh' }), T('^Werklijst', { in: '#secBar', sel: 'button' })],
      goal: { t: '^Op werklijst', sel: '#prBar:not([hidden]):has(#prBarSec option[selected]:checked) #prBarAdd:enabled' },
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [T('^Couplet 1', { sel: '#pages .ak-sh' }), T('^Werklijst', { in: '#secBar', sel: 'button' })] } }),
    // From the chart the learner names the section and chooses the private note. The adjacent band annotation has a different audience.
    J('lid-section-note', 'lid', 'weekly', 'phone', 'Find my own reminder and edit it while practising the chorus', {
      moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Song → section → Werklijst → my note',
      prep: c.sheetShown, steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), T('^Refrein', { sel: '#pages .ak-sh' }), tap('#secBar .sb-tile:has(.sb-private)')],
      trigger: { kind: 'the open song at home', path: `/liedjes/${c.ids.zomerregen}`, steps: [T('^Refrein', { sel: '#pages .ak-sh' }), tap('#secBar .sb-tile:has(.sb-private)')] },
      goal: '#prBar:not([hidden]):has(#prBarAdd:enabled) #prBarNote:not(:placeholder-shown)' }),
    J('leider-gegevens','leider','monthly','desk','Correct the key and title without transposing the song',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:3,budget:3,home:'Song → Gegevens',
      start:`/liedjes/${c.ids.zomerregen}`,prep:c.sheetShown,steps:[tap('#sFacts [data-fact=gegevens]')],goal:'#edData[open] [name=key]'}),
    J('lid-bewaard-zien','lid','weekly','desk','See the time of the last save while editing',{
      moment:'desk',hands:'both',eyes:'glance',noise:'quiet',momentBudget:0,budget:0,home:'Song → Bewerken',
      start:`/liedjes/${c.ids.zomerregen}`,steps:[],prep:async p=>{
        await p.go('/liedjes');
        await p.ev(`localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:true,tab:'text',prev:true}))`);
      },cleanup:c.sheetShown,goal:see('Bewaard',{sel:'#edSaved'})}),
    J('leider-conflict','leider','rare','desk','Review the changed lines before choosing a revision',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:2,budget:2,home:'Song → Conflict',
      start:`/liedjes/${c.ids.waterpoort}`,steps:[],prep:async p=>{
        // Restore a disconnected device's stale draft. Its base cannot
        // overwrite the server revision, even if the outbox runs first.
        await p.go('/liedjes');
        await p.ev(`const m=await (await fetch('/api/me')).json(),id=${c.ids.waterpoort};
          const key='akkoord.songs.draft.'+m.workspace.slug+'.'+m.workspace.id+'.'+m.id+'.'+id;
          localStorage.setItem(key,JSON.stringify({body:'Title: Waterpoort\\nTempo: 107\\n[Slot]\\nC F',base:0,t:Date.now(),client:'device'}))`);
      },cleanup:async p=>{
        await p.go('/liedjes');
        await p.ev(`const m=await (await fetch('/api/me')).json();
          localStorage.removeItem('akkoord.songs.draft.'+m.workspace.slug+'.'+m.workspace.id+'.'+m.id+'.${c.ids.waterpoort}')`);
      },goal:'#conflict[open] #confDiff .hdiff .dl:not(.d-gap)'}),
    J('lid-editsong', 'lid', 'monthly', 'desk', 'Edit the chords of a song', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Bewerken', prep: c.sheetShown, act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: '#pEdit' }),
    // Rare (UX §4ae, U70): a tab staff is written once per riff, while arranging a song.
    J('lid-tab-new', 'lid', 'rare', 'desk', 'Write a new tab staff in a grid (P32)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Song → Bewerken → Tab', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), editText(), ...addTab], goal: '#tabEdit .tgx.on' }),
    J('lid-part-lane', 'lid', 'rare', 'desk', 'Choose who plays a new staff without splitting the song', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Bewerken → Tab → Voor', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), editText(), ...addTab], goal: '#tabEdit #tgPart',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [editText(), ...addTab] } }),
    J('lid-bas-onder-regel','lid','rare','desk','Write a bass note under the second lyric and keep the following sung line',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:4,home:'Song → line menu → Tab hieronder → note → Gereed',prep:c.sheetShown,act:true,
      steps:[...songs,T('Bastonen',{sel:'[data-k]'}),...bassLine],
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.bastonen}`,steps:bassLine},
      goal:'#tabEdit:has(#tgPart option[value="Bas"]:checked):has(.tgx.on span) [data-a=ok]:enabled'}),
    J('lid-tab-plakken','lid','rare','desk','Paste a bass tab into an open song and review its instrument before adding it',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:4,home:'Song → Bewerken → cursor → paste → Toevoegen voor Bas',act:true,
      steps:[...songs,T('Bastonen',{sel:'[data-k]'}),...pasteTab],
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.bastonen}`,steps:pasteTab},
      goal:see('Toevoegen voor Bas',{sel:'#cpOffer [data-cp=yes]'})}),
    J('lid-fret-op-telefoon','lid','rare','phone','Fix one fret on the chart between takes, bass in hand',{
      moment:'one-hand',hands:'one',eyes:'chart',noise:'rehearsal',momentBudget:3,home:'Song → fret → number → Bewaar',prep:c.sheetShown,act:true,
      steps:[...songs,T('Bastonen',{sel:'[data-k]'}),...fixFret],
      trigger:{kind:'the chart already open',path:`/liedjes/${c.ids.bastonen}`,steps:fixFret},
      goal:'#tabEdit.tgfix [data-a=ok]:enabled'}),
    J('lid-blazers-raster','lid','rare','desk','Write an alto sax note directly in the bar grid',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:4,home:'Song → line menu → Tab hieronder → note → Gereed',prep:c.sheetShown,act:true,
      holdResponse:`/api/songroles/${c.ids.blazerstraat}`,
      steps:[...songs,T('Blazerstraat',{sel:'[data-k]'}),...horns],
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.blazerstraat}`,steps:horns},
      goal:'#tabEdit:has(.tgx.on span):not(:has(#tgStrings)) [data-a=ok]:enabled'}),
    J('lid-podium-eigen-partij', 'lid', 'weekly', 'phone', 'Read only the assigned drums on stage while playing', {
      moment:'hands-free', hands:'none', eyes:'chart', noise:'stage', momentBudget:0, home:'Liedjes → Waterpoort → Podium',
      steps:[...songs,T('Waterpoort',{sel:'[data-k]'}),tap('#sStage')].map(step=>({...step,pre:true})),
      trigger:{kind:'on stage',path:`/liedjes/${c.ids.waterpoort}`,steps:[tap('#sStage',{pre:true})]},
      goal:see('Drums',{sel:'#stage:not(:has(.ak-part ~ .ak-part, .ak-showparts)):has(.ak-st) .ak-part'}) }),
    // W35 (G25 B8, leader Q3 "Blad + Podium, eigen rol, tot klaar"): R2 on stage reads the remark said on
    // the aligned take for his own part, dotted at the line sung then; the singers' remark is not on his stand.
    J('lid-podium-mijn-opmerkingen', 'lid', 'weekly', 'phone', 'See the remarks for my own part on stage, at their words', {
      moment:'hands-free', hands:'none', eyes:'chart', noise:'stage', momentBudget:0, home:'Liedjes → Havenlicht → Podium',
      steps:[...songs,T('Havenlicht',{sel:'[data-k]'}),tap('#sStage')].map(step=>({...step,pre:true})),
      trigger:{kind:'on stage',path:`/liedjes/${c.ids.havenlicht}`,steps:[tap('#sStage',{pre:true})]},
      goal:`#stage:not(:has(.ak-rmk [data-remark="${c.podiumZang}"])):has(.ak-rmk path[data-remark="${c.podiumDrums}"][stroke-dasharray]) .ak-rmn[data-remark="${c.podiumDrums}"]` }),
    J('invaller-ziet-baslijn', 'invaller', 'weekly', 'phone', 'Play the bass part as a stand-in without a song assignment', {
      moment:'hands-free', hands:'none', eyes:'chart', noise:'rehearsal', momentBudget:0, home:'Liedjes → Waterpoort',
      steps:[...songs,T('Waterpoort',{sel:'[data-k]'})].map(step=>({...step,pre:true})),
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.waterpoort}`,steps:[]},
      goal:see('Bas',{sel:'#pages:has([data-showparts][aria-label*="Drums"]):has(.ak-st) .ak-part'}) }),
    // The arranger sees the same choices at both widths. Check both staves before accepting a batch of labels.
    J('leider-tabs-opruimen','leider','rare','desk','Review proposed labels for the bass and drum staves in one edit',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:3,home:'Bewerken → Partijen → Tabs zonder partij labelen → Overnemen',act:true,
      steps:[...songs,T('Onverdeeld',{sel:'[data-k]'}),editText(),...labelParts],
      trigger:{kind:'the song to organise',path:`/liedjes/${c.ids.onverdeeld}`,steps:[editText(true),...labelParts]},
      goal:'#edLabels:has(label ~ label select option:checked):not(:has(option[value=""]:checked)) .pri:enabled'}),
    // The writer changes text, opens the parts, and undoes the edit with the previously folded staff still visible.
    J('lid-ongedaan-na-inklappen','lid','rare','desk','Undo a real lyric edit after opening a folded staff',{
      prep:c.foldedStaff, moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:4,home:'Bewerken → lyric edit → Partijen → Alles open → Ctrl+Z',
      steps:[...songs,T('Heen en terug',{sel:'[data-k]'}),editText(),...undoFold],
      trigger:{kind:'editing the song',path:`/liedjes/${c.ids.heenenterug}`,steps:[editText(true),...undoFold]},
      goal:see('De boot vaart uit',{sel:'#srcHl:not(:has(.h-summary))'})}),
    J('lid-zangregel-na-partij', 'lid', 'weekly', 'phone', 'Read the next sung line with the bass part collapsed', {
      moment:'hands-free', hands:'none', eyes:'chart', noise:'stage', momentBudget:0, home:'Liedjes → Waterpoort',
      prep:c.sheetShown, steps:[...songs,T('Waterpoort',{sel:'[data-k]'})].map(step=>({...step,pre:true})),
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.waterpoort}`,steps:[]},
      goal:see('De boot vaart uit',{sel:'#pages:has([data-showparts]) .ak-ly'}) }),
    J('lid-tab-read', 'lid', 'weekly', 'phone', 'Read a typed tab staff with clear strings on the sheet, the stage and the paper preview (P48)', { moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0, home: 'Song (the sheet), Song → Podium',
      noPath: 'Paper preview and screen wrapping must be checked together. layout.mjs verifies the drawn staff on paper, the sheet and the stage.' }),
    J('lid-screen-flow', 'lid', 'weekly', 'desk', 'Read a short chart with a drawn staff and big grip diagrams on one screen, without blank bands (P51)', { moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0, home: 'Song (the sheet in Scherm), Song → Podium',
      noPath: 'needs a member with grip diagrams at 160% and a chart with a staff; covered by layout.mjs: 0 taps from the song at 390, 1024 and 1440 (the sheet), 1 tap for the stage' }),
    // P54: Samen on Podium cuts the song into chunks that fit every joined screen (UX §4aq). moment: what the
    // person's hands and eyes are doing; a pedal turn counts as hands-free, a key or tap does not.
    J('leider-chunk-turn', 'leider', 'weekly', 'desk', 'Lead a song for phones and tablets while playing: one turn moves the leader\'s screen and every follower to the same lines (P54, J45)', { home: 'Podium in Samen: the pedal, an arrow key, a tap or a swipe', moment: 'hands-free', hands: 'none', eyes: 'band', noise: 'stage', momentBudget: 0,
      noPath: 'Needs a tablet leader and two followers in the same live session. followset.mjs and chunks.test.ts compare pedal turns with solo reading.' }),
    J('leider-chunk-see', 'leider', 'weekly', 'desk', 'See where every screen ends: the numbered chunk boundaries and which screen sets the size (P54)', { home: 'Podium in Samen: a dashed line where each next chunk starts (solid with "nu" at the leader\'s chunk), "1/2 · maat: …" in the stage bar', moment: 'glance', hands: 'both', eyes: 'glance', noise: 'quiet', momentBudget: 3,
      noPath: 'needs a follower in the session; covered by followset.mjs: 0 taps, on screen as soon as Podium opens' }),
    J('lid-chunk-follow', 'invaller', 'weekly', 'phone', 'Follow on a phone in portrait while someone else leads from a tablet or laptop; look ahead without dropping out (P54)', { home: 'Samen → Volgen, then Podium; Naar nu after looking ahead', moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0,
      noPath: 'needs a leader in the session; covered by followset.mjs and stagepassage.mjs: 0 taps to follow every turn, a page read ahead stays until the leader reaches it (E30), 1 tap Naar nu' }),
    // P58 B9. The moment: at rehearsal, guitar on, iPad on a stand, the leader points at a bar so
    // everyone looks at the same spot on their own screen. In a Samen session the pen palette puts
    // Aanwijzen first; the stroke shows live on every screen with his name and fades.
    J('leider-point', 'leider', 'weekly', 'desk', "Point at a bar on everyone's screen in a Samen session (P58 B9)", { home: 'Podium or the sheet in Samen: the pen palette beside the tip → Aanwijzen (first)', moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 1,
      noPath: 'Needs a stylus and a live Samen session. followset.mjs checks the stroke on both followers and verifies that it fades.' }),
    // P58 B12. The moment: at rehearsal, guitar on, iPad on a stand, the leader spots a wrong chord
    // or word on the sheet or on Podium and fixes it in the text (the source of truth) in two taps: a
    // long press (pen or finger) on the chord or line, then Akkoord/Regel aanpassen: the editor (on
    // Podium a text dialog over it) opens with the caret there (pen.mjs: 390, 1180 and 1440).
    J('lid-fix-akkoord-telefoon','lid','monthly','phone','Correct the chord line during rehearsal',{
      moment:'one-hand',hands:'one',eyes:'screen',noise:'rehearsal',momentBudget:3,budget:3,home:'Song → chord line → Aanpassen',
      prep:c.sheetShown,start:`/liedjes/${c.ids.zomerregen}`,steps:[tap('#pages .ak-cl[data-ln]'),tap('#lineFix')],
      goal:'#stageFix[open]:has(#sfText:focus) [data-a=save]',act:true}),
    J('lid-brontekst-telefoon','lid','weekly','phone','Edit the full source between rehearsal takes',{
      moment:'one-hand',hands:'one',eyes:'screen',noise:'rehearsal',momentBudget:2,budget:2,home:'Song → Bewerken → source',
      prep:c.sheetShown,cleanup:c.sheetShown,start:`/liedjes/${c.ids.zomerregen}`,
      steps:[tap('#pEdit')],goal:'#vSongs[data-edit="1"] #src:not([readonly])'}),
    J('lid-voorbeeld-telefoon','lid','weekly','phone','See the source line on the sheet while editing',{
      moment:'one-hand',hands:'one',eyes:'screen',noise:'rehearsal',momentBudget:1,budget:1,home:'Song → Bewerken → Blad',
      start:`/liedjes/${c.ids.zomerregen}`,prep:async p=>{
        await p.go('/liedjes');
        await p.ev(`localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:true,tab:'text',prev:true}))`);
      },cleanup:c.sheetShown,steps:[tap('#bladTab',{vp:390})],
      goal:'#vSongs[data-edit="1"][data-prev="1"] #pages .ak-ly'}),
    J('leider-fix-chord', 'leider', 'monthly', 'desk', 'Fix a wrong chord from the sheet (P58 B12)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, prep: c.sheetShown, home: 'Song sheet → long press on the chord → Akkoord aanpassen', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ctx('#pages .ak-c')], goal: { t: '^Akkoord aanpassen', in: '.ctx', sel: 'button' },
      // On Podium at rehearsal (stand, guitar on): the same hold on the chord, the text opens over Podium.
      alts: [[...songs, T('Zomerregen', { sel: '[data-k]' }), tap('#sStage', { pre: true }), ctx('#stage .ak-c')]],
      trigger: { kind: 'the song sheet (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [ctx('#pages .ak-c')] } }),
    J('leider-fix-line', 'leider', 'monthly', 'desk', 'Fix a wrong word in a line from the sheet (P58 B12)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, prep: c.sheetShown, home: 'Song sheet → long press on the line → Regel aanpassen', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ctx('#pages .ak-ly')], goal: { t: '^Regel aanpassen', in: '.ctx', sel: 'button' },
      trigger: { kind: 'the song sheet (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [ctx('#pages .ak-ly')] } }),
    J('lid-chunk-take', 'lid', 'weekly', 'phone', 'Lead the song you brought in: take over from whoever leads now (P54)', { home: 'Samen → Overnemen', moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1,
      noPath: 'needs a session led by someone else; covered by followset.mjs: 2 taps (Samen, Overnemen), then the phone leads the laptop' }),
    // At the desk, select the song before entering the editor. Applying the full proposal remains deliberate.
    J('lid-aanvullen', 'lid', 'monthly', 'desk', 'Fill in missing bar lines and take the proposal (Aanvullen J3, P38)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Bewerken → Aanvullen (editor toolbar)', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), editText(), tap('#edFill'), tap('#fillPane .k-bars [data-take]')], goal: { t: 'Selectie opslaan', sel: '#tryApply:enabled' },
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [editText(), tap('#edFill'), tap('#fillPane .k-bars [data-take]')] } }),
    // An editor chooses the tool after opening the chart. The erase mode explains what it preserves before a spot can be touched.
    J('lid-aanvullen-tool', 'lid', 'monthly', 'desk', 'Fix one spot with a tool: wipe, bar lines, transpose or align a line or section (Gereedschap, P39)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Bewerken (beside Podium on a phone, U93) → Gereedschap → Wissen',
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), editText(), tap('#toolPal'), T('^Wissen', {sel:'.ctx [role=menuitem]'})], goal: see('De tekst blijft staan', {sel:'#textPane:has(#toolPal[data-tool=erase]) #toolOpt'}),
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [editText(), tap('#toolPal'), T('^Wissen', {sel:'.ctx [role=menuitem]'})] } }),
    J('lid-uitlijnen', 'lid', 'monthly', 'desk', 'Move a chord to a syllable while preparing a song for rehearsal', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Song → Bewerken → Gereedschap → Uitlijnen',
      steps:[...songs,T('Zomerregen',{sel:'[data-k]'}),editText(),tap('#toolPal'),T('^Uitlijnen',{sel:'.ctx [role=menuitem]'})],goal:'#alignDlg[open] .alChip.sel',
      trigger:{kind:'the song page (already open)',path:`/liedjes/${c.ids.zomerregen}`,steps:[editText(),tap('#toolPal'),T('^Uitlijnen',{sel:'.ctx [role=menuitem]'})]} }),
    J('lid-aanvullen-tab', 'lid', 'rare', 'desk', 'Put a tab staff under the chord row of a riff, with its measures, and fill it in the tab editor (Tab invoegen, P42)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Song → Bewerken → Tab → Waar', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), editText(), ...addTab], goal: '#tabEdit #tgWhere',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [editText(), ...addTab] } }),
    // Count choosing Plakken on the lyrics card. Merely seeing its heading
    // would not establish that the desk editor can actually import words.
    // Sheet actions begin with the sheet open, independently of the
    // preceding editor journey and which shard measured it.
    // The editor chooses paste explicitly. Verify the input for that source, keeping external lookups opt-in.
    J('lid-aanvullen-import', 'lid', 'monthly', 'desk', 'Bring in the words of a song from Meer → Liedacties → Tekst importeren, reviewed per section in the editor (P42)', { prep: c.sheetShown, moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Liedacties → Tekst importeren (opens Bewerken → Aanvullen with Tekst erbij)',
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ...importLyrics], goal: '#fillPane [data-card=lyrics] textarea[data-paste=lyrics]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [...importLyrics] } }),
    J('lid-aanvullen-bron', 'lid', 'monthly', 'desk', 'Add the missing chords (catalogue or paste) or words (LRCLIB or paste) through Aanvullen (P47)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Bewerken → Aanvullen → Akkoorden erbij / Tekst erbij',
      noPath: 'needs a song without chords or without words; covered by aanvullen.mjs: from the song 5 taps at 1440 and 390 (Bewerken, Aanvullen, Zoeken, Gebruiken, Alles overnemen)' }),
    // During editing the saved indicator already leads to history. Check the revision list via both the editor and song actions.
    J('lid-history', 'lid', 'monthly', 'desk', "See a song's earlier versions", { prep: c.sheetShown, moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → Bewerken → Bewaard, or Meer → Liedacties → Versies en geschiedenis → Geschiedenis',
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ...songMore, tap('.pop [data-a=versions]'), tap('#inspB [data-va=history]')],
      alts: [[...songs, T('Zomerregen', {sel:'[data-k]'}), editText(), tap('#edSaved:enabled')]],
      trigger: {kind:'reviewing the open chart',path:`/liedjes/${c.ids.zomerregen}`, steps:[editText(),tap('#edSaved:enabled')]},
      goal: '#inspB ul.hist [data-r]' }),
    J('lid-songstatus', 'lid', 'weekly', 'desk', 'Mark a song ready (status)', { prep: c.sheetShown, moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Song → Status', act: true,
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: '#sState,.view.active .objhead [data-objchip]' }),
    // U93: the status choice from a Liedjes row, without opening the song. Since S53 the row's ⋯ (Status
    // first): the status word on the row is a quiet label, as the status works itself out (P0-24).
    J('lid-songstatus-row', 'lid', 'weekly', 'phone', 'Set a song\'s status from the list (U93)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Liedjes → the row\'s ⋯ → Status', act: true,
      steps: [...songs, tap('#sList [data-song-menu]')], goal: { t: '^Klaar', in: '.pop', sel: '[role=menuitem]' },
      trigger: { kind: 'Liedjes (already open)', path: '/liedjes', steps: [tap('#sList [data-song-menu]')] } }),
    // U77: Finn plays drums (Ik → Profiel). From the list, the row menu starts with the status (one tap) and
    // leads with playing; grips and the tuner fold under Meer for him.
    J('drummer-status', 'moderator', 'weekly', 'phone', 'A drummer sets a song to Suggestie from the list', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Song row menu → Status (song page: the status chip)', act: true,
      steps: [...songs, tap(`[data-song-menu="${c.ids.zomerregen}"]`)], goal: { t: '^Suggestie', in: '.pop', sel: '[role=menuitem]' },
      trigger: { kind: 'the song list (already open)', path: '/liedjes', steps: [tap(`[data-song-menu="${c.ids.zomerregen}"]`)] } }),
    J('drummer-stop', 'moderator', 'weekly', 'phone', 'See the shared stop at the break without looking up other parts', {
      moment:'hands-free', hands:'none', eyes:'chart', noise:'stage', momentBudget:0, home:'Liedjes → Waterpoort → Podium',
      steps:[...songs,T('Waterpoort',{sel:'[data-k]'}),tap('#sStage')].map(step=>({...step,pre:true})),
      trigger:{kind:'on stage',path:`/liedjes/${c.ids.waterpoort}`,steps:[tap('#sStage',{pre:true})]},
      goal:see('STOP',{sel:'#stage .ak-rhythm[data-rhythm="STOP"]'}) }),
    // W78: Finn plays drums; Blad lezen Automatisch gives him Vorm, the road map, on first opening a song.
    J('drummer-vorm', 'moderator', 'weekly', 'phone', 'A drummer opens a song and reads its road map (Vorm), not the whole text', { moment: 'glance', hands: 'one', eyes: 'chart', noise: 'rehearsal', momentBudget: 2, home: 'Liedjes → the song (Blad lezen Automatisch: Vorm)',
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: { t: 'Vorm · aftellen', sel: '#pages .ak-s' },
      trigger: { kind: 'the song list (already open)', path: '/liedjes', steps: [T('Zomerregen', { sel: '[data-k]' })] } }),
    J('drummer-click', 'moderator', 'weekly', 'phone', 'Follow the main beats and grouped accents on Podium with both hands occupied', { moment:'hands-free', hands:'none', eyes:'chart', noise:'stage', momentBudget:0, home:'Meespelen → Klik instellen → Podium',
      noPath:'needs a running audio clock and a grouped 7/8 song, covered by tempo.mjs at 390 and 1024 with zero actions while playing' }),
    J('drummer-play', 'moderator', 'weekly', 'phone', 'A drummer plays a song from the list on the stage', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Song row menu → Spelen → Op het podium (song page: Podium)', act: true,
      steps: [...songs, tap(`[data-song-menu="${c.ids.zomerregen}"]`)], goal: { t: 'Op het podium', in: '.pop', sel: '[role=menuitem]' },
      trigger: { kind: 'the song list (already open)', path: '/liedjes', steps: [tap(`[data-song-menu="${c.ids.zomerregen}"]`)] } }),
    J('lid-tosetlist', 'lid', 'monthly', 'desk', 'Put a song on a setlist', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song menu → Op setlijst', act: true,
      steps: [...songs, tap('[data-song-menu="1"]')], goal: { t: 'setlijst', in: '.pop', sel: '[role=menuitem],button' } }),
    J('lid-plan', 'lid', 'monthly', 'desk', 'Plan a rehearsal', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Agenda → the day', act: true,
      steps: [...month, tap(`${day(c.day(5))} [data-a=day]`)], goal: '#insp .plpart [data-a=plan]' }),
    J('lid-gigpack', 'lid', 'weekly', 'phone', 'What time and where for the gig, what to bring', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 3, home: 'the gig\'s page (K47: the Draaiboek inline); Vandaag → Straks links there',
      steps: [nav('vandaag'), T('optreden', { in: '.view.active', sel: 'a' })], goal: see('Draaiboek|De Muziekkamer', { in: '#vAfspraak' }) }),
    J('lid-band-videos', 'lid', 'monthly', 'phone', 'Find the band video library without choosing a rehearsal', {
      moment:'desk', hands:'one', eyes:'screen', noise:'quiet', momentBudget:4, home:'Opnames → Video’s (I09: a night’s videos sit on that night)',
      steps:[nav('opnames'), tap('#rlVideo')], goal:'#bVideos:has(.vlist .vgrid) .vbar h3',
      trigger:{kind:'the library',path:'/opnames',steps:[tap('#rlVideo')]} }),
    J('lid-gear', 'lid', 'monthly', 'desk', 'Borrow or lend gear', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Spullen', act: true,
      steps: [nav('band'), T('Spullen', { sel: '[data-tab=spullen]' })], goal: '#bGear .gearCard .gearAsk summary, #bGear .gearCard [data-move]' }),
    J('lid-bring', 'lid', 'weekly', 'desk', 'Who brings what to the next rehearsal?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Band → Spullen → Wie neemt wat mee; the session → Wat we nodig hebben',
      steps: [nav('band'), T('Spullen', { sel: '[data-tab=spullen]' })], goal: '#wieneemtwat .ndCheck li' }),
    J('lid-search-phone', 'lid', 'daily', 'phone', 'Find the requested chart at rehearsal', { moment:'one-hand', hands:'one', eyes:'screen', noise:'rehearsal', momentBudget:2,
      // A rehearsal reader starts in sheet mode. Earlier editing journeys
      // in this persona may have persisted the full-screen editor instead.
      home:'Zoeken → Zomerregen → Enter', prep:c.sheetShown,
      steps:[tap('#srchBtn'), type('#srch input','Zomerregen',{ enter:true })],
      goal:`#vSongs.active.has-song[data-sheet-key^="b${c.ids.zomerregen}:"] #pages .ak-page` }),
    // W38 (A1 4D): R2 remembers a line, not the title; the hit opens the song at that section with the line marked.
    J('lid-zoek-regel', 'lid', 'weekly', 'phone', 'Find the song by a line of its text and land on that line', { moment:'one-hand', hands:'one', eyes:'screen', noise:'rehearsal', momentBudget:2,
      home:'Zoeken → a line of the text → Enter', prep:c.sheetShown,
      steps:[tap('#srchBtn'), type('#srch input','goot zingt',{ enter:true })],
      goal:`#vSongs.active.has-song[data-sheet-key^="b${c.ids.zomerregen}:"] #pages section[data-landed][data-sec="Couplet 2"] [data-landed-line]` }),
    J('lid-search', 'lid', 'daily', 'desk', 'Search across the band', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Zoeken (top bar)',
      steps: [tap('#srchBtn'), type('#srch input', 'Nachtbus')], goal: '#srList [role=option], #srList a, #srList button' }),
    J('lid-chord-look', 'lid', 'weekly', 'phone', 'Look up the grip in this section with the guitar in hand', {
      moment:'one-hand', hands:'one', eyes:'chart', noise:'rehearsal', momentBudget:1,
      home:'Liedje → tap the chord on the sheet', prep:c.sheetShown,
      holdResponse:`/api/songroles/${c.ids.zessnaren}`,
      steps:[...songs,T('Zes snaren',{sel:'[data-k]'})].map(step=>({...step,pre:true})).concat(tap(`#vSongs[data-sheet-key="b${c.ids.zessnaren}:0"] #pages .ak-c[data-c="D"]`,{releaseResponse:true})),
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.zessnaren}`, steps:[tap('#pages:has([data-showparts]) .ak-c[data-c="D"]')]},
      goal:'body:has(#pages [data-showparts]) #inspB #chordLook svg' }),
    // After finding the song, preview the chord, choose section scope, then choose a different shape. Reading alone cannot replace a band grip.
    J('lid-grip-section', 'lid', 'monthly', 'phone', 'Choose a grip for just the section being played, directly from the sheet', {
      moment:'one-hand', hands:'one', eyes:'chart', noise:'rehearsal', momentBudget:2,
      home:'Liedje → akkoord → Alleen in deze sectie', prep:c.sheetShown, act:true,
      steps:[...songs,T('Zes snaren',{sel:'[data-k]'})].map(step=>({...step,pre:true})).concat(tap('#pages:has([data-showparts]) .ak-c[data-c="D"]'),tap('#chordLook [data-section-grip]')),
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.zessnaren}`, steps:[tap('#pages:has([data-showparts]) .ak-c[data-c="D"]'),tap('#chordLook [data-section-grip]')]},
      goal:'#inspB:has([data-scope="1"].on) .vgrid button.gb[data-i]:not(.cur)' }),
    // During rehearsal a chord symbol is a searchable object. Verify the root,
    // quality and diagram, since the library also opens on a populated grid.
    J('lid-grip', 'lid', 'weekly', 'phone', 'Look up how to play a chord', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Grepen',
      steps: [...grepen, type('#gQ', 'F#m7', { enter: true })], goal: '#gLib:has(#gChooser [data-r="6"].on):has(#gChooser [data-q="m7"].on) #gGrid button.gb:has(svg)',
      alts: [[tap('#srchBtn'), type('#srch input', 'F#m7', { enter: true })], [tap('#srchBtn'), type('#srch input', 'Grepen', { enter: true }), type('#gQ', 'F#m7', { enter: true })]],
      trigger: { kind: 'using the chord finder during rehearsal', path: '/grepen', steps: [type('#gQ', 'F#m7', { enter: true })] } }),
    // Monthly (UX §4ae, U70): the weekly drill is of the songs someone is learning (inv-drill, one tap from Vandaag).
    // Sanne plays guitar: Grepen oefenen is in the row menu's Oefenen group (U77). For Jules (bass) it folds under Meer.
    J('lid-drill', 'leider', 'monthly', 'phone', 'Drill the chord changes of a song', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Oefenen → Trainer (or the song row menu → Oefenen → Grepen oefenen)', act: true,
      steps: [...songs, tap(`[data-song-menu="${c.ids.zomerregen}"]`)], goal: { t: 'Grepen oefenen', in: '.pop', sel: '[role=menuitem]' } }),
    J('lid-print', 'lid', 'monthly', 'desk', 'Print a song for the music stand, columns evened out (P36)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Liedjes → ⋯ → Afdrukken (desktop: song → Afdrukken)', act: true,
      steps:[...songs, tap(`[data-song-menu="${c.ids.zomerregen}"]`,{vp:390,opener:true}),T('Zomerregen',{sel:'[data-k]',vp:1440})],
      goal:{sel:'#sPrint,.pop [role=menuitem]', t:'^Afdrukken'} }),
    // With one hand on the instrument, closing needs one tap. Opening practice via Meer on a phone and starting the tuner are preparation. Never auto-start the microphone.
    J('lid-dialoog-sluiten', 'lid', 'weekly', 'phone', 'Close the tuner and return to practice without using the microphone', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Oefenen → Stemapparaat → Sluiten',
      steps: [nav('oefenen'), tap('#prTune')].map(step=>({...step,pre:true})),
      trigger: {kind: 'the tuner in practice', path: '/oefenen', steps: [tap('#prTune', {pre: true})]},
      goal: '#tunerDlg[open] .ovClose[aria-label="Sluiten"]', act: true }),
    J('lid-tuner', 'lid', 'weekly', 'phone', 'Tune my instrument', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Oefenen → Stemapparaat (U52)', act: true,
      steps: [nav('oefenen')], goal: '#prTune' }),
    J('lid-members', 'lid', 'monthly', 'desk', 'Who is in the band and who plays what?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Leden',
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' })], goal: '[data-person]' }),
    J('lid-stats', 'lid', 'rare', 'desk', 'What did the band do this year?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Statistiek', act: true,
      steps: [nav('band')], goal: '#bYear a.tmain' }),
    J('lid-kroniek', 'lid', 'rare', 'desk', "The band's history (Kroniek)", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Overzicht → Kroniek',
      steps: [nav('band')], goal: '#bKron ol.kroniek li' }),
    J('lid-delen-insta', 'lid', 'monthly', 'phone', 'Share the public release link in a story', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:4, home:'Scene → Luisteren → Net uit → Delen → Link kopiëren',
      steps:[nav('scene'),tap('#scTabs [data-tab=luisteren]'),tap('[data-fresh-release] [data-ls-share]'),tap({sel:'#relShare[open] [data-copy*="/p/"]',trusted:true})], goal:{sel:'#relShare[open] [data-copy*="/p/"]',t:'Gekopieerd'} }),
    J('lid-cijfers', 'lid', 'monthly', 'desk', 'Who did our new release reach? (U29, E17, E83)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Releases tile (phone: the Bandpagina row) → Bandpagina → Releases: the follower total, notices sent and the people who listened per release (one real listen, once per person), never who',
      steps: [nav('band'), tap('#bRelTile a.tmain', { vp: 1440 }), tap('#bSecs [data-tab=bandpagina]', { vp: 390 })], goal: '#relNums' }),
    J('lid-news', 'lid', 'rare', 'desk', "What's new in Akkoord", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'avatar menu → Wat is nieuw',
      steps: [...who, menu('^Wat is nieuw')], goal: '#ovNews article[data-entry] .ovlist li' }),
    // I20 F18: the chapter list is on Hulp: from the avatar menu (later-hulp) and from Ik's footer, Hulp en rondleiding.
    J('lid-rondleiding', 'lid', 'rare', 'phone', 'Open the tour later: the chapter list', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Ik → Hulp en rondleiding',
      steps: [...ik, tap('#ikTour')], goal: '#hulpTour [data-chapter=akkoord]' }),
    J('later-hulp', 'lid', 'rare', 'phone', 'Find the tour and the explanation of a place later', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 2, home: 'avatar menu → Hulp',
      steps: [...who, menu('^Hulp')], goal: '#hulpTour [data-chapter=akkoord]' }),
    // I20 F15: the role chapters. A stand-in finds Invallen first in Voor jou; a quiet
    // member finds Het hoognodige under Per rol.
    J('inv-rondleiding', 'invaller', 'once', 'phone', 'The tour for a stand-in: my leerlijst, the gig, their version, the night', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Ik → Hulp en rondleiding → Voor jou → Invallen',
      steps: [...ik, tap('#ikTour')], goal: '#hulpTour [data-list=voor-jou] [data-chapter=invallen]' }),
    J('stil-hoognodige', 'lid', 'rare', 'phone', 'Only the essentials: say if I come, the set on paper, the dates in my own calendar', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 4, home: 'Ik → Hulp en rondleiding → Per rol → Het hoognodige (a new lid: Alleen het hoognodige on the line on Vandaag)',
      steps: [...ik, tap('#ikTour'), tap({ t: 'Per rol', in: '#hulpTour', sel: 'summary' })], goal: '#hulpTour [data-chapter=hoognodige]' }),
    J('lid-report', 'lid', 'rare', 'desk', 'Report a problem to the admin', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'avatar menu → Probleem melden', act: true,
      steps: [...who], goal: { t: 'Probleem melden', in: '.pop', sel: '[role=menuitem],button' } }),
    // A musician without a band chooses the public space and its introduction topic before writing. Entering Scene alone must not put them straight into a public composer.
    J('nob-cafe', 'zonderband', 'weekly', 'phone', 'Find the introduction topic as a new musician without a band', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 4, home: 'Scene → Pleinen → Café → Stel je voor',
      steps: [...pleinen, ...introduction], goal: '#tConv .cvf textarea[placeholder^="Ik ben"]',
      trigger: { kind: 'choosing a forum to introduce myself', path: '/scene/pleinen', steps: introduction } }),
    J('nob-firstpost', 'zonderband', 'rare', 'phone', 'Write an introduction in the Café without a band', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 5, home: 'Scene → Pleinen → Café → Stel je voor → Schrijven',
      steps: [...pleinen, ...introduction], goal: '#tConv .cvf textarea[placeholder^="Ik ben"]' }),
    J('nob-plein-propose', 'zonderband', 'rare', 'phone', 'Propose a new forum as an independent musician', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 5, home: 'Scene → Pleinen → Plein voorstellen',
      steps: [...pleinen, tap('#plProposeBox summary')], goal: '#plPropose input[name=title]' }),
    J('nob-day1', 'muzikantnieuw', 'rare', 'phone', 'Find the first steps as a musician without a band', {
      moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Voor jou → Welkom', steps: [nav('scene')], goal: '#scWelcome a:first-of-type[href="/ik/muzikantkaart"]' }),
    J('nob-voorjou', 'zonderband', 'weekly', 'phone', 'Find this week’s calls from home without a band', {
      moment: 'glance', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Voor jou', steps: [nav('scene')], goal: '#scWeek a[href="/scene/prikbord"]' }),
    J('inv-voorjou', 'invaller', 'weekly', 'phone', 'See my incoming requests or local opportunities', {
      moment: 'glance', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Voor jou', steps: [nav('scene')], goal: '#ivQs .ivq, #scWeek a' }),
    J('leider-voorjou', 'leider', 'weekly', 'desk', 'Check my band’s calls and upcoming opportunities', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Voor jou', steps: [nav('scene')], goal: '#scCalls .fyrow, #scWeek a' }),
    J('lid-luisteren', 'lid', 'daily', 'phone', 'Hear the latest music from people I follow', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:2, home:'Scene → Voor jou → Nieuw van wie je volgt',
      prep:c.listenFollow?.(true), steps:[nav('scene'),tap('#scMusic [data-play-release]')], goal:'#recNow .np-links a[href*="/r/"]' }),
    J('lid-nu-live', 'lid', 'weekly', 'phone', 'Watch a live performance by a musician I follow', {
      liveNow:true,act:true,moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:2,
      home:'Scene → Voor jou → Nu live bij wie je volgt',prep:c.listenFollow?.(true),
      steps:[nav('scene')],goal:`#scLive a[href="/live/${c.liveId}"]` }),
    // E23: the band's own members hear it is live; Nu live on Vandaag (not only for followers).
    J('lid-band-live', 'lid', 'weekly', 'phone', 'My band is live and I am not there: watch it', {
      liveNow:true,act:true,moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:2,
      home:'Vandaag → Nu live → Kijken; the bell or push: one tap to the player',
      // From Vandaag the Kijken link; from the bell its row (a button that opens /live/{id}).
      steps:[],goal:{ t:'^Kijken$|De Demoband.*nu live', sel:`.view.active a[href="/live/${c.bandLiveId}"], #insp .ntl button[data-n]` },
      trigger:{ kind:'bell (De Demoband is nu live)', path:'/liedjes', steps:[tap('#noticeBtn')] } }),
    // E24 (P0-32): one watch link per night. The leader posts it in the band's
    // group app from the night's Live block; a fan opens it before the night.
    J('leider-live-delen', 'leider', 'monthly', 'phone', 'Post the link to tonight’s stream in the group app', {
      liveNow:true,act:true,moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:3,
      home:'Vandaag → tonight → Live → Link delen',
      steps:[tap('#tStraks a.tmain')],goal:'#vAfspraak .bc-event [data-watch-share]',
      trigger:{ kind:'the night open', path:`/afspraak/${c.bandNightId}`, steps:[] } }),
    // E27 (P0-34): a lid who missed tonight's stream watches it back at once,
    // from the night, while the video stays in the streamer's tray.
    J('lid-terugkijken', 'lid', 'monthly', 'phone', 'Watch back the band stream I missed', {
      liveNow:true,afterLive:true,moment:'glance',hands:'one',eyes:'screen',noise:'ambient',momentBudget:2,
      home:'Vandaag → tonight → Terugkijken; the bell, push or mail (Terugkijken klaar): one tap to the player',
      steps:[tap('#tStraks a.tmain'),tap('#vAfspraak .bc-event [data-replay-night]')],goal:'#vLive video[src*="/archive/file"]',
      trigger:{ kind:'the night open', path:`/afspraak/${c.bandNightId}`, steps:[tap('#vAfspraak .bc-event [data-replay-night]')] } }),
    J('fan-kijklink-vooraf', 'bezoeker', 'rare', 'phone', 'Open the stream link from WhatsApp before the gig', {
      liveNow:true,moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:1,
      home:'/kijken/{key} → Komend with the countdown and Herinner me',
      start:c.watchLink, steps:[], goal:'[data-countdown]' }),
    // E79 (I12): a lid makes a kijklink for family on tonight's Live block;
    // family without an account open it from WhatsApp and watch the band-only stream.
    J('lid-kijklink-maken', 'leider', 'monthly', 'phone', 'Make a watch link for my family on tonight’s Live block', {
      liveNow:true,act:true,moment:'one-hand',hands:'one',eyes:'glance',noise:'ambient',momentBudget:3,
      home:'Afspraak (tonight) → Live → Kijklinks → Nieuwe kijklink',start:`/afspraak/${c.bandNightId}`,
      steps:[tap('.bc-event [data-kijk-open]'),tap('dialog.bc [data-kijk-new]')],goal:'dialog.bc [data-kijk-form] [name=label]' }),
    J('fam-kijklink', 'bezoeker', 'rare', 'phone', 'Family without an account watch the band’s stream from the kijklink in WhatsApp', {
      liveNow:true,moment:'glance',hands:'one',eyes:'screen',noise:'ambient',momentBudget:1,
      home:'/kijken/{token} → Live kijken (one tap)',
      start:c.kijkLink, steps:[], goal:'#watch' }),
    // E29: before the show the band picks who looks after the live chat, so nobody on stage has to.
    J('leider-live-mods', 'leider', 'monthly', 'phone', 'Before the gig, pick who looks after the live chat', {
      liveNow:true,moment:'one-hand',hands:'one',eyes:'glance',noise:'ambient',momentBudget:2,
      home:'Afspraak → Live instellen → Moderatoren',start:`/afspraak/${c.demo.gig}`,
      steps:[tap('[data-bc=settings]')],goal:'.bc [data-mods] [data-mod-list] input' }),
    // E29: Video en live names the plans with live on and leads to that plan's switch.
    J('adm-live-plan', 'admin', 'once', 'desk', 'Let bands go live: find the plan switch from Video en live', {
      liveNow:true,moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:5,home:'Beheer → Inrichten → Video en live → Live bij Basis',
      steps:[tap('#admBtn'), ...admTab('inrichten'), tap('.admsubs [data-view=video]'), tap('#fwLivePlans [data-live-plan=basis]')],goal:'#admBasis.admfocus [name=live]' }),
    J('lid-premiere-video', 'lid', 'monthly', 'phone', 'Join a video première at the shared position', {
      moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:1, act:true,
      home:'Video première notification → Meekijken', prep:c.premiereVideo,
      start:`/scene/muzikanten/${c.premiereVideoCard}/r/${c.premiereFilm}`, steps:[], goal:'#relPage:has([data-release-video] video) ak-premiere [data-join]' }),
    J('lid-premiere', 'lid', 'monthly', 'phone', 'Join a musician’s audio première from the notification', {
      moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:1, act:true,
      home:'Première notification → Meeluisteren', prep:c.premiere,
      start:`/scene/muzikanten/${c.listeningCard}/r/${c.listeningRelease}`, steps:[], goal:'ak-premiere [data-join]' }),
    J('lid-tijdreactie', 'lid', 'monthly', 'phone', 'Pick a moment on a followed musician’s waveform and comment under my name', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, act:true, home:'Scene → Voor jou → recent release → choose a moment on the waveform → comment',
      prep:c.listenFollow?.(true), steps:[nav('scene'),tap(`#scMusic [data-release="${c.listeningRelease}"] a.lslink`),tap('.relScrub input')], goal:'#releaseComments form:not([hidden]) textarea' }),
    J('lid-aanraden', 'lid', 'monthly', 'phone', 'Recommend a recent track to our followers as the band', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, act:true, home:'Scene → Voor jou → Nieuw van wie je volgt → Aanraden → confirm the name',
      prep:c.listenFollow?.(true), steps:[nav('scene'),tap(`#scMusic [data-release="${c.listeningRelease}"] [data-ls-options]`),tap(`#scMusic [data-recommend="${c.listeningRelease}"]`)], goal:'#recDlg[open] [type=submit]' }),
    J('nieuw-ontdekken', 'nieuw', 'monthly', 'phone', 'Discover an artist and follow them while the track plays', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:4, home:'Scene → Luisteren → Nieuw op deze server → Nu speelt',
      prep:c.listenFollow?.(false), steps:[nav('scene'),tap('#scTabs [data-tab=luisteren]'),tap(`[data-listen=nieuw] [data-play-release="${c.listeningRelease}"]`),tap('#recNow [data-volg]')], goal:'#recNow [data-volg][aria-pressed=true]' }),
    J('lid-scene', 'lid', 'monthly', 'desk', "What's on in the scene?", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Scene → Uitagenda',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]')], goal: '.view.active li[data-item] a[data-ev]' }),
    J('band-support-reply', 'lid', 'monthly', 'desk', 'Reply to a support request on behalf of the band', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Scene → Uitagenda → Gezocht voor een avond → Wij willen wel',
      steps:[nav('scene'),tap('#scTabs [data-tab=agenda]'),tap('#scAgenda [href="/scene/spelen/support"]'),tap(`#pkList [data-post="${c.supportCall}"]`)],
      trigger:{kind:'the call in a saved search notice',path:`/scene/prikbord/${c.supportCall}`,steps:[]},goal:'#pkReactForm textarea' }),
    // W40 (A1 4F, F27): R15 Koperkapel wants a support slot. Its lid puts the ask up where bands put notes, the Prikbord's Plaatsen, as the band.
    J('band-gezocht-avond', 'tweebands', 'monthly', 'desk', 'Ask other bands for an evening to play support, as our band', { who:'R15', moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:6, act:true,
      home:'Koperkapel → Scene → Prikbord → Plaatsen → Gezocht voor een avond',
      steps:[tap('#bandBtn'), menu('Koperkapel'), nav('scene'), T('^Prikbord$', { sel: '[data-tab=prikbord]' }), tap('#pkPlace'), menu('Gezocht voor een avond')],
      goal:'#pkForm:has(#pkSubmit:enabled) input[name=title]' }),
    // The stand-in chooses the short-term board before placing an anonymous offer. Keep the board choice distinct from looking for a permanent band. On a phone Scene is under Meer.
    J('inv-wilspelen', 'invaller', 'once', 'phone', 'Offer to play a session without publishing my name', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:4, home:'Scene → Uitagenda → Wil spelen → Plaatsen',
      holdResponse:'/api/prikbord',
      steps:[nav('scene'),tap('#scTabs [data-tab=agenda]'),tap('#scAgenda [href="/scene/spelen/wil-spelen"]'),tap('#pkPlace',{releaseResponse:true})],
      trigger:{kind:'Wil spelen in Uitagenda',path:'/scene/spelen/wil-spelen',steps:[tap('#pkPlace')]},goal:'#pkForm:has(#pkSubmit:enabled) input[name=commit][value=sessie]' }),
    J('lid-event-names', 'lid', 'monthly', 'phone', 'See who is playing at the jam', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Scene → Uitagenda → Wie komt er',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap(`#scList [data-ev="${c.demo.jam}"]`)], goal: '#scPeople .scpill' }),
    J('lid-spelen-week', 'lid', 'weekly', 'desk', 'Find the jam in this week’s list', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Scene → Uitagenda → Deze week',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap('#scPeriods [data-period=week]')], goal: `#scAgenda:has([data-period=week][aria-pressed=true]):has(#scDays [data-day="${gigDay}"]:enabled) #scList [data-ev="${c.demo.jam}"]` }),
    J('lid-spelen-vanavond', 'lid', 'weekly', 'phone', 'Find a jam tonight', { gigDay: true, moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Scene → Uitagenda → Vanavond',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap('#scPeriods [data-period=tonight]')], goal: `#scList [data-ev="${c.demo.jam}"]` }),
    J('doc-beginners', 'zonderband', 'monthly', 'phone', 'Find a beginner-friendly jam to share with a student', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:4, home:'Scene → Uitagenda → Niveau → Beginners welkom → Delen',
      steps:[nav('scene'),tap('#scTabs [data-tab=agenda]'),tap('#scLevel [data-level=beginners]',{opt:true}),tap(`#scList [data-ev="${c.regularJam}"]`)],goal:'#scEvent:has(#scLevelText) [data-sc=share]' }),
    J('lid-vaste-avond', 'lid', 'monthly', 'phone', 'Follow a recurring jam without signing up for a date', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Scene → Uitagenda → Vaste avonden → Volgen', act: true,
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap('#scPeriods [data-period=series]')], goal: `#scList [data-series="${c.regularJam}"]` }),
    // SC16: the phone bar's third slot is the Scene for a lid (Oefenen for an invaller), so the daily look is one tap.
    J('lid-scene-open', 'lid', 'daily', 'phone', "What's new in the scene, on the sofa with my phone (SC16)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Scene in the bar (third slot) → Voor jou',
      steps: [nav('scene')], goal: '#scWeek a' }),
    J('lid-cafe-read', 'lid', 'daily', 'phone', 'Read what is new in the café and my pleinen', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Scene → Voor jou → Uit je pleinen → the topic (2)',
      prep: c.cafeUnread, steps: [nav('scene'), tap(`#scForum a[href$="/scene/onderwerp/${c.cafePost}"]`)],
      alts: [[nav('overleg'), tap(`#talkIndex a.unread[href$="/scene/onderwerp/${c.cafePost}"]`)]],
      goal: { in: '#vScene', sel: '#tConv .cvm', t: 'Wie gaat er mee deze week' } }),
    J('lid-bar-swap', 'lid', 'rare', 'phone', 'Put the Scene in the bar instead of Oefenen (SC16, E51)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Meer → Scene in de balk zetten (phone), or Ik → Instellingen → Weergave → In de balk op je telefoon', act: true,
      steps: inst('weergave', 'f-bar3'), goal: '[data-set=bar3][data-v=scene]' }), // Meer's one tap and Automatisch are checked in phonebar.mjs
    J('lid-prikbord', 'lid', 'monthly', 'desk', 'Post on the Prikbord', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Scene → Prikbord → Plaatsen', act: true,
      steps: [nav('scene'), T('^Prikbord$', { sel: '[data-tab=prikbord]' })], goal: '#pkPlace' }),
    // K50: Bericht on a bandmate's card opens (or resumes) the one-on-one: no channel, no name, no form.
    // The goal is the Gesprek itself (its header and composer), not a list that might hold one.
    J('lid-dm', 'lid', 'monthly', 'phone', 'Message one bandmate privately ("neem jij de DI-box mee?")', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: "Band → Leden → the bandmate's card → Bericht (also Wie leest mee in a channel)",
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' }), T('Sanne', { sel: '[data-person]' }), T('^Bericht\\b', { in: '#inspB', sel: 'button' })],
      // J40: from Overleg, where messages are read: + in the Inbox header lists the bandmates at every width (S48).
      alts: [[nav('overleg'), tap('#tkInboxAdd', { opener: true }), tap({ t: 'Sanne', in: '.pop', sel: '[role=menuitem]' })],
        [nav('band'), T('Sanne', { in: '#bGallery', sel: '.mcard' }), T('^Bericht\\b', { in: '#inspB', sel: 'button' })]],
      goal: '#vTalk .tkdirect' }),
    J('lid-crewtasks', 'lid', 'monthly', 'phone', 'My tasks at gigs', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 4, home: 'Vandaag → Te doen',
      noPath: 'crew.mjs follows a separate recruited helper through sign-up and confirmation. Jules has no accepted crew assignment.' }),
    // U56 batch B3: the Liedjes rows, the song bar's facts and Bronnen's takes.
    J('lid-songs-state', 'lid', 'daily', 'phone', 'Which songs are ready, which need work, which have we not played in a while?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Liedjes (each row: status word, played, takes, my leerlijst)',
      steps: [...songs], goal: '#sList .sl-meta .stw' }),
    J('lid-song-setlist', 'lid', 'weekly', 'phone', 'Put the open song on a setlist (U86: ⋯ in the song header on a phone)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Song → ⋯ → Spelen → Op setlijst', act: true,
      // Also from Liedjes: the row's ⋯ (the same grouped song actions) has Op setlijst under Spelen.
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), tap('#sInfo', { vp: 1440 }), objMore], alts: [[...songs, tap(`#sList [data-song-menu="${c.ids.zomerregen}"]`, { opener: true })]], goal: { t: '^Op setlijst', sel: '#inspB [data-a=setlist],.pop [role=menuitem]' },
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [tap('#sInfo', { vp: 1440 }), objMore] } }),
    J('lid-song-rhythm', 'lid', 'weekly', 'phone', 'See which songs the band played recently while preparing a set', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, home: 'Liedjes → played rhythm on each row',
      steps: [...songs], goal: '#sList [data-k] .sl-rhythm', trigger: { kind: 'song list', path: '/liedjes', steps: [] } }),
    // G25 B9: the chip opens Jouw partij in {song}: what I play there and my own lines, per section.
    J('lid-mijn-partij-tik', 'lid', 'weekly', 'phone', 'Open my assigned part from the song', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Song → Jij: … → Jouw partij',
      steps: [...songs, T('Waterpoort', {sel:'[data-k]'}), T('Jij: Drums', {sel:'#sRoles'})], goal: '#ownPart[open] [data-own=write]',
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.waterpoort}`, steps: [T('Jij: Drums', {sel:'#sRoles'})] } }),
    // G25 B9 (leader 23 Dec: someone tried to add a part for sax and could not find it): an
    // instrument the band never had is in Jouw partij's one list, two taps from the song.
    J('lid-eigen-partij-sax', 'lid', 'monthly', 'desk', 'Add my own part on an instrument the band never had (sax) to a song', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Song → Jij: … → Wat je speelt',
      steps: [...songs, T('Waterpoort', {sel:'[data-k]'}), tap('#sRoles'), pick('#ownPart[open] #opInst', 'altsaxofoon')], goal: '#ownPart[open] [data-own=join]',
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.waterpoort}`, steps: [tap('#sRoles'), pick('#ownPart[open] #opInst', 'altsaxofoon')] } }),
    // G25 B5 (leader 23 Dec: "gewoon een woord selecteren en dan een opmerking", "in de render bij het
    // woord ... alsof je met een pennetje iets heb aangemerkt"): on the song, select a word in the
    // render and the bar beside it offers Opmerking; the popover at the dashed mark takes the remark.
    J('lid-woord-opmerking', 'lid', 'weekly', 'desk', 'Say something about one word of the song, at that word', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Song → select the word → Opmerking', act: true,
      steps: [...songs, T('Waterpoort', {sel:'[data-k]'}), selword('boot'), tap('#rmSel [data-rs=remark]')], goal: '#rmPop:not([hidden]) form[data-rp-form=new] input',
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.waterpoort}`, steps: [selword('boot'), tap('#rmSel [data-rs=remark]')] } }),
    // G25 B6 (leader 23 Dec: "text is backbone ... we moeten iets nieuws bedenken voor text versie"):
    // Noor edits a line someone asked about; in Bewerken the same pen mark sits at the word in the
    // text, and its written line opens the same popover there, without leaving the editor.
    J('leider-opmerking-in-tekst', 'leider', 'weekly', 'desk', 'Read the remark at the line I am editing, in the text', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, home: 'Song → Bewerken → the written line beside the word', act: true,
      prep: async p => {
        await p.go('/liedjes');
        await c.sheetShown(p);
        // A bandmate's open remark on "vaart" of Waterpoort, on the song's current revision (once).
        await p.ev(`const s=await (await fetch('/api/songs/${c.ids.waterpoort}')).json();
          const l=(await (await fetch('/api/songs/${c.ids.waterpoort}/comments')).json()).items||[];
          if(l.some(r=>r.body==='Hier langer aanhouden?'&&r.state==='open'))return;
          const rows=s.body.split('\\n'),row=rows.findIndex(x=>x.includes('vaart')),col=row<0?-1:rows[row].indexOf('vaart');
          if(row<0)return;
          await fetch('/api/songs/${c.ids.waterpoort}/comments',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},
            body:JSON.stringify({text:'Hier langer aanhouden?',anchor:{kind:'text',rev:s.rev,row,col,row2:row,col2:col+5}})})`);
      },
      steps: [...songs, T('Waterpoort', {sel:'[data-k]'}), editText(), tap('#textPane .edwrap .ak-rmn')], goal: { t: 'Hier langer aanhouden', sel: '#rmPop:not([hidden]) .rp-body' },
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.waterpoort}`, steps: [editText(), tap('#textPane .edwrap .ak-rmn')] } }),
    // After finding the song, the member opens Meespelen and chooses the external source. Opening a chart cannot consent to playback.
    J('lid-luister-youtube-telefoon', 'lid', 'weekly', 'phone', 'Choose the YouTube source from the open song', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 2, home: 'Song → Luisteren → YouTube', act: true,
      steps: [...songs, T('Lantaarn', {sel:'[data-k]'}), tap('#sLinks [data-play]')], goal: {t:'YouTube', sel:'#dkSrc [data-src]'},
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.lantaarn}`, steps: [tap('#sLinks [data-play]')] } }),
    // W29 (G25 B7, R2 Lies comparing her sax break with the original: "over een deel van youtube"): playing along
    // with the song's YouTube original (Luisteren, then YouTube: opening a chart never starts an outside player),
    // the reference lane and its composer sit right under the player. Its prep forgets this device's pick for the song,
    // so every measurement starts as the first time (and runs after lid-luister-youtube-telefoon, which needs no pick).
    J('lid-opmerking-origineel', 'lid', 'weekly', 'desk', 'Say something about part of the original (YouTube) while playing along', {
      moment: 'desk', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 2, prep: c.ytStub, home: 'Song → Luisteren → YouTube → the composer under its player (Opmerking bij YouTube 1:12…, Van and Tot)',
      steps: [...songs, T('Lantaarn', {sel:'[data-k]'}), tap('#sLinks [data-play]'), tap('#dkSrc [data-src=m0]', { ifShown: true, opt: true })], goal: '#dkLanes.dk-ref .rfs form.rcbar textarea[placeholder^="Opmerking bij YouTube"]',
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.lantaarn}`, steps: [tap('#sLinks [data-play]'), tap('#dkSrc [data-src=m0]', { ifShown: true, opt: true })] } }),
    // W30: Werklijst is a study verb on the song page (the row under the head) from tablet width up;
    // on a phone the row stays in ⋯ so the sheet keeps its room (leader, 24 Dec).
    J('lid-song-work', 'lid', 'weekly', 'phone', 'Add the open song to my practice list', {
      moment:'one-hand', hands:'one', eyes:'screen', noise:'rehearsal', momentBudget:2, prep:c.sheetShown, home:'Song → Werklijst (the study row; on a phone ⋯ → Op mijn werklijst)',
      steps:[...songs,T('Zomerregen',{sel:'[data-k]'}),tap('#sPractice',{vp:1440}),objMore,tap('.pop [data-a=practice]',{vp:390})], goal:'#prBar',
      trigger:{kind:'on the song',path:`/liedjes/${c.ids.zomerregen}`,steps:[tap('#sPractice',{vp:1440}),objMore,tap('.pop [data-a=practice]',{vp:390})]} }),
    // W30 (A1 3C): R2 studying a song drills its changes from its page. Sanne plays guitar, so Oefen grepen is in her row;
    // on a phone it is in the song's ⋯ (leader, 24 Dec).
    J('lid-oefen-grepen', 'leider', 'weekly', 'phone', 'Drill the chord changes of the song I am studying, from its page', {
      moment:'one-hand', hands:'one', eyes:'screen', noise:'quiet', momentBudget:2, prep:c.sheetShown, home:'Song → Oefen grepen (the study row; on a phone ⋯ → Oefen grepen)', act:true,
      steps:[...songs,T('Zomerregen',{sel:'[data-k]'}),objMore], goal:'#sPrepare #sTrain, .pop [role=menuitem][data-a=train]',
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.zomerregen}`,steps:[objMore]} }),
    // W30 (A1 3C): R1 with a stand-in puts the song she has open on the stand-in's leerlijst; the chip says whose list it is on.
    // On a phone the chip's action is in ⋯ (leader, 24 Dec).
    J('leider-leerlijst-geven', 'leider', 'monthly', 'desk', "Put the open song on the stand-in's leerlijst", {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:2, prep:c.sheetShown, home:'Song → Op de werklijst van chip (lids) → Vera (on a phone ⋯ → Op de werklijst van…)', act:true, fold:true,
      steps:[...songs,T('Zomerregen',{sel:'[data-k]'}),tap('#sLearnOf',{vp:1440}),objMore,tap('.pop [data-a=learn]',{vp:390})], goal:{t:'Vera',sel:'[data-choice]'},
      trigger:{kind:'the open song',path:`/liedjes/${c.ids.zomerregen}`,steps:[tap('#sLearnOf',{vp:1440}),objMore,tap('.pop [data-a=learn]',{vp:390})]} }),
    J('lid-song-click', 'lid', 'weekly', 'phone', 'Start the chart tempo while picking up an instrument', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, home: 'Song → tempo beside the key signature', act: true,
      steps: [...songs,T('Zomerregen', {sel:'[data-k]'})], goal: '#sFacts [data-fact=bpm]',
      trigger: { kind: 'the open song', path: `/liedjes/${c.ids.zomerregen}`, steps: [] } }),
    J('lid-song-facts', 'lid', 'daily', 'phone', "A song's key, tempo and my part", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Song → the facts row under the header (on a phone the header\'s second line)',
      steps: [...songs, T('Zomerregen', { sel: '[data-k]' })], goal: '#sFacts .fchip' }),
    J('lid-source-pick', 'lid', 'weekly', 'desk', 'Which take do we learn from?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Song → Bronnen (the reference on top, each take a mini waveform with its rating)',
      steps: [...songs, tap(rowTakes(c.ids.zomerregen))], alts: [[...songs, T('Zomerregen', { sel: '[data-k]' }), tap('#sRecBtn')]], goal: '#sRecs li.sr-t .sr-wave svg, #sRecs li.sr-t .jbar' }),
    J('lid-sources', 'lid', 'weekly', 'desk', "Open a song's YouTube or Spotify source", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Song → Bronnen', act: true,
      steps: [...songs, tap(rowTakes(c.ids.lantaarn))], alts: [[...songs, T('Lantaarn', { sel: '[data-k]' }), tap('#sRecBtn')]], goal: ':is(#insp,.pop,.view.active) :is(.source-link,.bron-l) :is(a[href*="youtu"],a[href*="spotify"])' }),
    // J36: Volgen on the bandgids row; the name opens the band page, which has it too.
    J('lid-follow', 'lid', 'rare', 'desk', 'Follow another band', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Scene → Gids → Bands → Volgen on the row (or the band page)', act: true,
      steps: [nav('scene'), tap('#scTabs [data-tab=gids]'), T('^Bands$', { sel: '[data-tab=bands]' })], goal: '.view.active [data-volg=band]' }),
    // P52: a guitarist suggests a versiering (hammer-on/pull-off) on a chord of the open song:
    // tap the chord on the sheet, open Versieringen, tick one. It is saved with the song text.
    // A guitarist at home, working out the song with the instrument in hand: tap the chord on
    // the sheet, its versieringen are listed beside the diagram; the tick is the act (UX §4am).
    // The arranger opens the grip editor after preview. A reader tapping a chord must not change its shared ornament.
    J('lid-versiering', 'lid', 'monthly', 'desk', 'Mark one or two versieringen (hammer-on/pull-off notes) on a chord in the song', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Song → tap the chord → Andere greep kiezen → tick a versiering', act: true,
      prep: c.sheetShown, steps: [...songs, T('Zes snaren', { sel: '[data-k]' }), tap('#pages:has([data-showparts]) .ak-c[data-c="D"]'), tap('#chordLook button')], goal: '#inspB .orn [data-o]',
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zessnaren}`, steps: [tap('#pages:has([data-showparts]) .ak-c[data-c="D"]'), tap('#chordLook button')] } }),
    J('lid-musician', 'lid', 'monthly', 'desk', 'Find a musician in the Gids and see their level', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Scene → Gids → Muzikanten → their page (U65)',
      steps: [nav('scene'), tap('#scTabs [data-tab=gids]'), tap('#mkList a.mkname')], goal: '#vScene:has(#scGuide [data-tab=muzikanten][aria-current=page]) #mpPage' }),
    J('lid-card-instrument', 'lid', 'rare', 'phone', 'Reuse a fixed band instrument on my card without publishing', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Muzikantkaart → Uit je profiel', act: true,
      steps: [...ik, ikSec('muzikantkaart', 'Muzikantkaart'), tap('#mkSuggest [data-addinst=drums]')], goal: '#mkInsts [data-rminst=drums]' }),
    J('lid-own-recording', 'lid', 'rare', 'phone', 'Add a solo recording to my personal library', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Mijn opnames → Opname toevoegen', act: true,
      steps: [...ik, tap('#ovOwn .tmain', { vp: 1440 }), tap('#ikSecs [data-tab=opnames]', { vp: 390 })], goal: '#ownAdd' }),
    J('leider-ask-card', 'leider', 'monthly', 'phone', 'Ask a musician to stand in, from their card', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Scene → Gids → Muzikanten → Vragen om in te vallen (U65)', act: true,
      steps: [nav('scene'), tap('#scTabs [data-tab=gids]')], goal: '[data-mk=inval]' }),
    J('lid-upload', 'lid', 'weekly', 'desk', 'Upload a rehearsal recording', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Opnames → Toevoegen (asks: Wat is het?)', act: true,
      steps: [nav('opnames')], goal: '#rNew' }),
    // U97a: the next day, at home with the recorder's SD card. The upload form is the whole journey: the
    // MARK presses and the BWF start are read on upload and need no tap of their own.
    // The musician still has a recorder in hand. Measure up to choosing
    // the file. recordingdates.mjs verifies both imported markers.
    // Meer adds one tap on a phone. Choose the file explicitly after opening Toevoegen, without activating the microphone.
    J('lid-recorder-marks', 'lid', 'weekly', 'desk', "Upload the recorder's WAV; its MARK presses arrive as markers (U97a)", { moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 1, home: 'Opnames → Toevoegen → bestand → Uploaden', act: true,
      steps: [nav('opnames'), tap('#rNew')], goal: '#rForm label.rpick:has(#rFile)',
      trigger: { kind: 'adding a file to Opnames', path: '/opnames', steps: [tap('#rNew')] } }),
    // Logging tonight's jam needs a deliberate save. The trigger starts
    // among the evenings so opening and submitting the form still count.
    J('lid-record', 'lid', 'weekly', 'phone', 'Log a jam the planner did not have', { moment: 'one-hand', hands: 'one', eyes: 'glance', noise: 'rehearsal', momentBudget: 1, home: 'Vandaag → Snel → Avond vastleggen; or Agenda → Geweest → Avond vastleggen (K27, 20 Dec)', act: true,
      steps: [tap('#wSnel [data-q=night]')], alts: [[...sessions, tap('#snNew')]], goal: '#sessionForm button[type=submit]',
      trigger: { kind: 'checking past evenings in Agenda', path: '/agenda/geweest', steps: [tap('#snNew')] } }),
    // Snel keeps the actions the bar has no place for (U83): Opnemen opens the recorder form.
    J('lid-record-vandaag', 'lid', 'weekly', 'phone', 'Start recording the rehearsal from Vandaag (U83)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Vandaag → Snel → Opnemen', act: true,
      steps: [nav('vandaag'), tap('#wSnel [data-q=record]')], goal: '[data-a=record]' }),

    // ---------------- band leader (Sanne, a lid) ----------------
    J('leider-who-open', 'leider', 'weekly', 'desk', 'Who still has to answer for that day?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Agenda (the day part)',
      steps: daySheet(prop, c.prop), goal: '#insp .plwho dt.a-geen + dd .pname' }),
    // J40: on a phone Herinner sits beside the open count in Kom je? (the card's own Herinner at 1440, its part first on the day).
    J('leider-remind', 'leider', 'weekly', 'desk', 'Nudge who has not answered for a rehearsal', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Agenda (the day part) → Nog geen antwoord → Herinner', act: true,
      steps: [...daySheet(prop, c.prop)], goal: { t: 'Herinner', in: '#insp,.pop', sel: 'button' },
      trigger: { kind: 'push', path: `/planner/${m}?event=${c.prop}`, steps: [] } }),
    // E12 (UX §4ay): the regelaar read "ik kan" from a bandmate in the group chat and fills it in on the
    // day sheet: the name under Wie kan er? → Kan. The answer shows "via Sanne"; the bandmate can change it.
    J('leider-answer-for', 'leider', 'weekly', 'phone', 'Fill in a bandmate\'s answer heard in the group chat, marked via {naam} (E12)', { home: 'the day sheet → Wie kan er? → the name → Kan', moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 3, act: true,
      steps: [...daySheet(prop, c.prop), tap('#inspB .plwho [data-for]')], goal: { t: '^Kan$', in: '.pop', sel: '[role=menuitem]' },
      trigger: { kind: 'the date in Agenda', path: `/planner/${m}?event=${c.prop}`, steps: [tap('#inspB .plwho [data-for]')] } }),
    // Bevestigen in sight (band leader, 20 Dec 2026): an open date is confirmed from Komend's row on a phone
    // and from Maand's "Nog te bevestigen" line on the desk, never behind ⋯.
    J('leider-confirm-date', 'leider', 'weekly', 'phone', 'Confirm a proposed date in one tap', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, budget: 2, act: true,
      home: 'Agenda → Komend: the row\'s Bevestigen; Maand: Nog te bevestigen',
      steps: upcoming, goal: `#agList [data-confirm="${c.prop}"], #plConfirm [data-confirm-ev="${c.prop}"]` }),
    // Klopt nog (band leader, 20 Dec 2026): re-confirm your own answers before they go stale, always in sight on Komend.
    J('lid-still-right', 'lid', 'weekly', 'phone', 'My old answers: do they still hold?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, act: true,
      home: 'Agenda → Komend: Alles klopt nog on top, Klopt nog per row',
      steps: upcoming, goal: '#agStill [data-still-all]' }),
    J('leider-confirm', 'leider', 'weekly', 'desk', 'Confirm a proposed rehearsal (U51: the decision tops the day sheet)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Agenda → the day → Bevestigen', act: true,
      // On a phone Bevestigen of a voorstel stays in Kom je? on top (band leader's decision, 19 Dec 2026).
      steps: daySheet(prop, c.prop), goal: { t: 'Bevestig', in: '#insp .pldecide,#inspB .plkom', sel: 'button' } }),
    // I20 F14 (chapter 13.4): partners, crew and fans come in as Aanhang, chosen on the same invite row.
    J('aanhang-uitnodigen-zien', 'lid', 'rare', 'phone', 'Where do I invite a partner or a fan as Aanhang?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Band → Leden → Uitnodigen als Aanhang',
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' })], goal: { t: 'Aanhang', in: '#invTier', sel: 'label' } }),
    J('leider-invite', 'leider', 'monthly', 'desk', 'Invite a new member', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Leden → Uitnodigen (the first row)', act: true,
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' })], goal: '[data-b=inv]' }),
    // U81: Leden's rows carry no controls; the row opens the member's card with every action on that member.
    J('leider-tier', 'leider', 'monthly', 'desk', "Change someone's tier (lid, invaller, aanhang)", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: "Band → Leden → the member's card (Soort lid)", act: true,
      // J40: the Leden tile on Band's Overzicht has every player's face; a face opens the same card as the Leden row.
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' }), T('Jules', { sel: '[data-person]' })], alts: [[nav('band'), T('Jules', { in: '#bGallery', sel: '.mcard' })]], goal: '[data-tier-seg] [data-tier]' }),
    // J49: setting the band up once at the desk: per part who normally plays it, each part's role
    // chosen from what the members play (no free text), the people who play it offered first.
    // J57: the leader gives a song's part its instrument from the one list (Bezetting: Iemand of een rol toevoegen → Instrument).
    // G25 B9: the song's chip opens Jouw partij first; the whole Bezetting is one tap on (one more tap than before).
    // Arrange from the chart, independent of the previous task's saved
    // editor mode. On phones the full-screen editor hides the chart header.
    // The leader is arranging at a desk. Count choosing the instrument
    // separately from the decision to add another part to this song.
    // Instrument and cue are optional under Meer. Count that disclosure and both taps of the instrument picker. A singer must really be selected.
    J('leider-song-part', 'leider', 'monthly', 'desk', "Give a song's part its instrument at the desk: who plays the tweede stem, on what (J57)", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 5, home: 'Song → Jij: … → Hele bezetting → Iemand of een rol toevoegen → Meer → Instrument',
      prep: c.sheetShown, steps: [...songs, T('Zomerregen', { sel: '[data-k]' }), ...addPart], goal: '.songRoles .srExtra[open] select[name=instrument]:has(option[value=zang]:checked)',
      alts: [[...songs, tap(`[data-song-menu="${c.ids.zomerregen}"]`), menu('^Bezetting'), ...chooseInstrument]],
      trigger: { kind: 'arranging from the open chart', path: `/liedjes/${c.ids.zomerregen}`, steps: addPart } }),
    J('leider-score', 'leider', 'monthly', 'desk', 'See who is missing across the next dates and open the next line-up', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Leden → Vaste bezetting → a date',
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' }), tap('#bLineup a.lnbar')], goal: '#vAfspraak [data-b=kom] .plslots' }),
    J('leider-band-lineup', 'leider', 'rare', 'desk', "Set the band's usual line-up by person and choose the main part", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Leden → Vaste bezetting → Bezetting aanpassen', act: true,
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' }), tap('#bLineup [data-lineup-band]')], goal: 'dialog.lued .luedl .luedr' }),
    J('leider-requests', 'leider', 'monthly', 'phone', 'Let in someone who asked to join', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Band → Leden → Wacht op jullie; Vandaag → Te doen (Beslissen)', act: true,
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' })], goal: '#wacht [data-allow], #approvals [data-approval]' }),
    J('host-person-jam', 'zonderband', 'monthly', 'phone', 'Organize a jam as a named person without a band', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Scene → Uitagenda → Een avond organiseren',
      steps:[nav('scene'),tap('#scTabs [data-tab=agenda]'),tap('#scOrganize')], goal:'#scNewNight #scHost input[name=venue]' }),
    // P0-37 (leader 22 Dec 2026): a night hosted by a person may be Openbaar, on /uitagenda under the host's name.
    J('host-avond-openbaar', 'zonderband', 'monthly', 'phone', 'Put my own night on the public agenda', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Scene → Uitagenda → Een avond organiseren → Openbaar',
      steps:[nav('scene'),tap('#scTabs [data-tab=agenda]'),tap('#scOrganize')], goal:'#scNewNight #scPublic:not([hidden]) input[name=public]' }),
    J('host-jam-night', 'leider', 'monthly', 'phone', 'In a loud room, see who plays now and next on each instrument', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 4,
      home: 'Scene → Uitagenda → Open jam → Avondlijst',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap(`#scList [data-ev="${c.demo.jam}"]`), tap('#scNight summary')],
      trigger: {kind: 'the jam already open', path: `/scene/${c.demo.jam}`, steps: [tap('#scNight summary')]},
      goal: '#scNight[open] .nightrows' }),
    // P0-41 (leader 22 Dec 2026): someone walks in without signing up; the host puts them on the list.
    J('host-binnenloper', 'leider', 'monthly', 'phone', 'On the night, put someone who walked in on the list so they play in the rotation', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 4,
      home: 'Scene → Uitagenda → Open jam → Avondlijst → Binnenlopers',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap(`#scList [data-ev="${c.demo.jam}"]`), tap('#scNight summary')],
      trigger: {kind: 'the jam already open', path: `/scene/${c.demo.jam}`, steps: [tap('#scNight summary')]},
      goal: '#scNight[open] #scWalkForm input[name=wname]' }),
    // E96 (leader 22 Dec 2026, C23): the jam board: the balance per instrument, and a name moved into a round by tap.
    J('host-bord', 'leider', 'monthly', 'phone', 'In a dark café, see the balance per instrument and put someone else in this round', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 4,
      home: 'Scene → Uitagenda → Open jam → Avondlijst → a name under Nu',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap(`#scList [data-ev="${c.demo.jam}"]`), tap('#scNight summary')],
      trigger: {kind: 'the jam already open', path: `/scene/${c.demo.jam}`, steps: [tap('#scNight summary')]},
      goal: '#scNight[open] .nightbal li' }),
    J('host-jam-repeat', 'leider', 'rare', 'desk', 'Plan a regular jam at home and check the dates before saving', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6,
      home: 'Scene → Agenda → Open jam → Organiseren → Herhalen',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap(`#scList [data-ev="${c.demo.jam}"]`), pick('#scHost [name=monthly_count]', '3')],
      trigger: {kind: 'the jam already open', path: `/scene/${c.demo.jam}`, steps: [pick('#scHost [name=monthly_count]', '3')]},
      goal: '#scDates:not(:empty)' }),
    J('leider-until', 'leider', 'rare', 'desk', "Set or move an invaller's last day", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: "Band → Leden → the invaller's card", act: true,
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' }), T('Vera', { sel: '[data-person]' })], goal: '[data-until-of]' }),
    J('leider-leerlijst', 'leider', 'monthly', 'desk', 'Give the invaller songs to learn', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Agenda → the gig → its set block: Werklijst uit deze set', act: true,
      // M54 (A2 COH-3): one Werklijst; it is given from the gig it is for, no longer from Band → Leden.
      steps: [...upcoming, tap(`#agList [data-gig="${c.demo.jam}"] .agwhen`)], goal: '#afLearn:not([hidden]) #afLearnGo' }),
    // E91: learn these 40 by Friday. From the gig itself, its set (in set order, with the set's key, capo and
    // version) onto the invaller's werklijst: the gig page's set block, the invaller picked, one button.
    J('invaller-40', 'leider', 'monthly', 'desk', "Give the stand-in exactly this gig's songs to learn", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Agenda → the gig → its set block: Werklijst uit deze set (invaller picked) → Op de werklijst zetten', act: true,
      steps: [...upcoming, tap(`#agList [data-gig="${c.demo.jam}"] .agwhen`)], goal: '#afLearn:not([hidden]) #afLearnGo' }),
    // I09: readiness has one home, on top of the gig's page; Vandaag → Straks and Band → Overzicht point there.
    J('leider-ready', 'leider', 'weekly', 'desk', 'Is the band ready for the gig? (U45)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'the gig page → Klaar voor …? (first block; Straks and Band → Overzicht point there)',
      steps: [tap('#tReady')], alts: [[nav('band'), tap('#bReady a')]], goal: { t: 'Klaar voor', in: '#vAfspraak [data-b=klaar]', sel: 'h3' } }),
    // S97 P1 (row 3): Noor (R1), weekly between work: "who hasn't answered for Saturday?". Straks on Vandaag
    // names them for who may manage the gig; one tap opens the day sheet, whose face reminds that bandmate.
    J('leider-wie-nog-niet', 'leider', 'weekly', 'phone', 'Who has not answered for the next gig, from Vandaag (S97)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, budget: 2,
      home: 'Vandaag → Straks: n nog geen antwoord → the day sheet: Geen antwoord with their names (Herinneren beside it)', now: 'Band → Overzicht → Klaar voor → the gig → Kom je? (4–5)',
      steps: [tap('#tStraks #tWaiting')], goal: '#inspB .plwho dt.a-geen + dd .pname' }),
    // W23 (A1 2B): Vandaag carries the regelaar's dates: per date of the coming week, one line while it needs her.
    J('leider-week-regelen', 'leider', 'weekly', 'phone', 'This week\'s dates from Vandaag: chase who has not answered, confirm a ready proposal (W23)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, budget: 1, maxTaps: 1, act: true,
      home: 'Vandaag → Straks: *2 nog geen antwoord · Voorstel do 19:30* with Herinner (or *Voorstel za · iedereen kan* with Bevestigen)', now: 'Agenda → Komend → the date → the day sheet → Herinneren (3–4), nothing on Vandaag',
      prep: c.askedYesterday, steps: [], goal: '#tStraks .tregel [data-regel-remind]' }),
    J('leider-ready-day', 'leider', 'weekly', 'phone', 'From "Klaar voor" to the gig\'s day: who still answers (U45)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Band → Overzicht → the Klaar voor line → the gig page', act: true,
      steps: [nav('band')], goal: '#bReady a[href*="/afspraak/"]' }),
    // K24: Compleet waits for every lid, and for an invaller only on a date the band asked them for.
    J('leider-complete', 'leider', 'weekly', 'phone', 'Is the gig at the end of the week complete? (K24)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Agenda → the answer button → the day sheet: Compleet, or who is not settled',
      steps: daySheet(gigDay, c.demo.jam), goal: '#inspB .plpart :is(.plok,.plwho)',
      trigger: { kind: 'push', path: gig } }),
    J('leider-links', 'leider', 'rare', 'desk', 'Revoke an invite link', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Leden → Links en zoeken', act: true,
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' })], goal: '#lnLinks [data-revoke]' }),
    J('leider-bandpage', 'leider', 'rare', 'desk', 'Edit what others see of us (band page)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Bandpagina (the pencil on the page itself)', act: true,
      steps: [nav('band'), tap('[data-tab=bandpagina]')], goal: '#overdeband [data-bp=edit]' }),
    J('leider-bandphoto', 'leider', 'rare', 'desk', 'Put our group photo on the band page', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Bandpagina → the pencil on the page itself', now: 'no band photo (only a logo)', act: true,
      steps: [nav('band'), tap('[data-tab=bandpagina]'), tap('#overdeband [data-bp=edit][data-blk=hero]')], goal: '[data-bp=photo]' }),
    J('leider-geheime-link', 'leider', 'monthly', 'phone', 'Make a private preview link from a release', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:4, act:true, home:'Release → Delen → Geheime link maken → Kopiëren',
      start:`/scene/bands/1/r/${c.secretID}`, steps:[tap('[data-rel-share]'),tap('#relSecret [data-secret-create]')],goal:'#relSecret [data-secret-copy]' }),
    J('leider-release-choose','leider','rare','desk','Review the audience of a take from Scene',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:6,home:'Scene → Iets uitbrengen → Take → audience',
      steps:[...startRelease,tap('#releaseStart [data-source=take]'),tap(`#bpPickList [data-pick="${c.take}"]`)],goal:'#relDlg [name=title]'}),
    J('leider-release-bestand','leider','rare','desk','Release a studio recording from a file',{
      ...releaseRoute,home:'Scene → Iets uitbrengen → Bestand → Uitbrengen',steps:[...fileRelease,confirmRelease]}),
    J('leider-release-plan','leider','rare','desk','Schedule a studio recording for Friday',{
      ...releaseRoute,home:'Scene → Iets uitbrengen → Bestand → Op een tijdstip → Inplannen',
      steps:[...fileRelease,tap('#relDlg [data-when=schedule]'),confirmRelease]}),
    J('leider-release','leider','rare','desk','Release the take reviewed in Recordings',{
      ...releaseRoute,home:'Opnames → take → Uitbrengen',steps:[...songTakes(),takePage,tap('#rMain [data-release-take]'),confirmRelease]}),
    J('lid-release-live-take','lid','monthly','phone','Release an open performance take',{
      ...releaseRoute,momentBudget:2,home:'Take → Uitbrengen',start:`/opnames/${c.take}`,steps:[tap('#rMain [data-release-take]'),confirmRelease]}),
    J('leider-release-concept','leider','rare','desk','Finish scheduling a shared draft',{
      ...releaseRoute,prep:c.draftRelease,home:'Scene → Iets uitbrengen → Verder met → Inplannen',steps:[...startRelease,tap('#releaseStart [data-resume]'),confirmRelease]}),
    J('leider-release-bewerken','leider','rare','desk','Correct the title from the release itself',{
      moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:6,home:'Release → Bewerken → Bewaren',
      start:`/scene/bands/1/r/${c.secretID}`,steps:[tap('#relPage [data-edit-release]'),{op:'replace',spec:'#relDlg [name=title]',text:{from:'Lantaarn',to:'Lantaarn in de zaal'}},confirmRelease],
      goal:see('Lantaarn in de zaal',{sel:'#relTitle'}),cleanup:c.restoreTitle}),
    // The leader reviews a specific take via the song row or library. Changing its audience remains an explicit choice on that take.
    J('leider-audience', 'leider', 'monthly', 'desk', 'Listen to a take, then decide who may hear it', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Opnames → take: waveform first, then Wie hoort dit? (U56 #7)', act: true,
      steps: [...songTakes(), takePage], alts: [[...songs, tap(rowTakes(c.ids.zomerregen)), tap('#sRecs .sr-t[data-take] .sr-o')]],
      goal: '.rladder [data-step=aanhang]',
      trigger: { kind: 'listening on the take page', path: `/opnames/${c.take}`, steps: [] } }),
    J('leider-releases', 'leider', 'monthly', 'desk', 'What did we release, how many follow us?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Bandpagina → Releases',
      steps: [nav('band'), tap('#bRelTile a.tmain', { vp: 1440 }), tap('#bSecs [data-tab=bandpagina]', { vp: 390 })], goal: '#relNums' }),
    // The leader chooses the band and its public channel before drafting. Meer adds one phone tap from home. On the band card the real composer is two taps away.
    J('leider-post', 'leider', 'monthly', 'desk', "Publish a band post", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Bandpagina → Berichten van de band', act: true,
      steps: [nav('band'), tap('[data-tab=bandpagina]'), tap('#bPost')], goal: '#knCompose textarea',
      trigger: { kind: 'on our Scene card', path: `/scene/bands/${c.ws}`, steps: [tap('#knChannel [href$="#knCompose"]')] } }),
    J('leider-plan', 'leider', 'rare', 'desk', 'Are we running out of space? (plan)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Instellingen → Plan en gebruik',
      steps: [nav('band'), T('Bandinstellingen', { sel: '[data-tab=instellingen]' }), bandGroup('plan')], goal: '#bPlanVal' }),
    J('leider-remove', 'leider', 'rare', 'desk', 'Remove a member', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: "Band → Leden → the member's card (Uit de band halen, U81)", act: true,
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' }), T('Jules', { sel: '[data-person]' })], goal: '#inspB [data-rm]' }),
    J('leider-lesbrief', 'leider', 'rare', 'desk', 'Make a Lesbrief link for pupils', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Setlijst → Meer → Lesbrief… (phone: ⋯ → Lesbrief, U89)', act: true,
      steps: [...nextSet, tap('[data-a=options]', { vp: 1440 }), setMore],
      goal: { t: '^Lesbrief', sel: '[data-a=lesbrief],.pop [role=menuitem]' } }),
    // H21: from the panel, an assignment for the next lesson and the page as pupils see it (H20 budget: four from the panel, the take a pick).
    J('leider-oefenlijst', 'leider', 'weekly', 'desk', 'Set what the pupils practise for the next lesson and see the page as they will', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 8,
      home: 'Setlijst → Meer → Lesbrief… → Opdracht toevoegen → Zo zien leerlingen het', act: true,
      steps: [...nextSet, tap('[data-a=options]', { vp: 1440 }), setMore, T('^Lesbrief', { sel: '[data-a=lesbrief],.pop [role=menuitem]' }), tap('#lbPanel [data-b=addtask]'), tap('#lbPanel [data-b=preview]')],
      goal: '#lbPreview:not([hidden])' }),
    J('leider-welke-set', 'leider', 'weekly', 'desk', 'Which set fits the next show? Compare its tempo outline with the others', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Setlijsten (Meer → Setlijsten on a phone, M32) → Eerstvolgende setlijst',
      steps: [nav('setlijsten')],
      goal: '#lNext .verloop svg[role=img], #lList .setarc[role=img]' }),
    // J53-1: ordering the set at the desk, "does it flow?": Het verloop draws the set as a tempo map where the duration strip was (0 taps
    // in the page); a member on the phone finds the same drawing under the running order. A block opens its song, as the row does.
    J('leider-set-flow', 'leider', 'weekly', 'desk', 'Does the set flow? Tempo jumps and keys at a glance (J53-1)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Setlijst → Het verloop (where the duration strip was)',
      steps: [...nextSet], goal: '#lCurve .verloop svg[role=img]' }),
    // P56: the set for the binder: Afdrukken opens the Papier rows (holes, sides) before printing.
    J('leider-setbinder', 'leider', 'rare', 'desk', 'Set up the set print for the binder: holes and sides (P56)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Setlijst → Meer → Afdrukken → Map (phone: ⋯ → Afdrukken)', act: true,
      steps: [...nextSet, tap('[data-a=options]', { vp: 1440 }), setMore, tap({ t: '^Afdrukken', sel: '[data-a=print],.pop [role=menuitem]' })],
      goal: '#setPaper [data-ps=punch][data-v="4"]' }),
    // E33 (P0-62): the leader prints the set for a quiet member who reads from paper: their part, key, capo and paper.
    J('leider-print-stil-lid', 'leider', 'monthly', 'desk', 'Print the set for a bandmate who reads from paper, with their part, key and paper', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: '2.23',
      home: 'Setlijst → Meer → Afdrukken → Voor wie (phone: ⋯ → Afdrukken)',
      steps: [...nextSet, tap('[data-a=options]', { vp: 1440 }), setMore, tap({ t: '^Afdrukken', sel: '[data-a=print],.pop [role=menuitem]' }), pick('dialog[open] #setPaper select[data-pwho]', String(c.julesID))],
      goal: { t: 'Jules', sel: 'dialog[open] #setPaper [data-pwhohint]' } }),
    J('leider-direct-terms', 'leider', 'rare', 'desk', 'Record what was agreed when a café called the band directly', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:2, act:true,
      home:'Afspraak → Voorwaarden met de organisator', start:`/afspraak/${c.announcedGig}`,
      steps:[tap('#afAgreement summary')], goal:'#afTerms [name=label]' }),
    J('lid-organiser-set', 'lid', 'rare', 'phone', 'Give the venue the titles and composers after the gig', {
      moment:'one-hand', hands:'one', eyes:'screen', noise:'stage', momentBudget:2, act:true,
      home:'Afspraak → Erna → Setlijst voor de organisator', start:`/afspraak/${c.demo.live}?fase=erna`,
      steps:[tap('#afOrganiserSet summary')], goal:'#afOrganiserSet [data-copy]' }),
    J('leider-plot-gig', 'leider', 'rare', 'phone', 'Open the plan for this gig from its day sheet', { moment:'one-hand', hands:'one', eyes:'screen', noise:'stage', momentBudget:2, home:'Afspraak → Draaiboek → Podiumplan',
      start:`/afspraak/${c.announcedGig}`, steps:[tap('#vAfspraak a[href*="/band/podiumplan?event="]')], goal:'#ppIn [data-f=mic][value="Beta 52"]' }),
    J('engineer-inputs', 'bezoeker', 'rare', 'phone', 'Check the first channel on the gig briefing without signing in', { moment:'glance', hands:'one', eyes:'glance', noise:'stage', momentBudget:1, home:'Briefing → Inputlijst',
      start:c.engineerBrief, steps:[], goal:see('Beta 52',{sel:'.channels td'}) }),
    J('leider-podiumplan', 'leider', 'rare', 'desk', 'Send the stage plot to the sound engineer', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Podiumplan → link', act: true,
      steps: [nav('band'), T('Podiumplan', { sel: '[data-tab=podium]' })], goal: '[data-p=link]' }),
    J('leider-podiumfill', 'leider', 'rare', 'desk', 'Start the stage plot from our line-up', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Podiumplan → Begin met jullie bezetting', act: true,
      steps: [nav('band'), T('Podiumplan', { sel: '[data-tab=podium]' })], goal: '#ppStart [data-p=fill]' }),
    // K47 step 3: a member cannot make a date; the leider invites someone she knows for that part, for that date only.
    J('leider-invite-date', 'leider', 'rare', 'phone', 'Someone cannot make a rehearsal: invite a musician you know for that part, for that date only (K47)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: 'the afspraak page → the open part → Iemand uitnodigen', act: true,
      start: `/afspraak/${c.demo.later}`, steps: [tap('#vAfspraak [data-b=kom] .plslot.open [data-a=invitedate]')], goal: '#trialInvite[open] [data-create]',
      trigger: { kind: 'push', path: `/afspraak/${c.demo.later}`, steps: [tap('#vAfspraak [data-b=kom] .plslot.open [data-a=invitedate]')] } }),
    // PERSONAS R1 want #3, a stand-in fast: monthly, not rare (W50, A1 journeys-lead L9).
    J('leider-findsub', 'leider', 'monthly', 'desk', 'Find a stand-in for a gig', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Agenda → gig → Invaller zoeken', act: true,
      steps: [...daySheet(gigDay, c.demo.jam), manage], goal: { t: 'Invaller zoeken', in: '#insp,.pop', sel: 'button,a' } }),
    J('leider-name', 'leider', 'rare', 'desk', "Change the band's name or logo", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Instellingen', act: true,
      steps: [nav('band'), T('Bandinstellingen', { sel: '[data-tab=instellingen]' }), bandGroup('band'), tap('[data-unfold="bandnaam"]')], goal: '#bNameIn' }),
    J('leider-export', 'leider', 'rare', 'desk', 'Download the band export', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Instellingen', act: true,
      steps: [nav('band'), T('Bandinstellingen', { sel: '[data-tab=instellingen]' }), bandGroup('gegevens')], goal: '#bExport' }),
    J('leider-rest', 'leider', 'rare', 'desk', 'Put the band to rest', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Instellingen → Ingrijpend', act: true,
      steps: [nav('band'), T('Bandinstellingen', { sel: '[data-tab=instellingen]' }), bandGroup('ingrijpend')], goal: '#restBtn' }),
    J('leider-crew', 'leider', 'rare', 'desk', 'Ask a helper for the door at a gig (crew task)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Agenda → the gig page → Crew (I09: a block on the gig, with the same dialog)', act: true,
      steps: [...upcoming, tap(`#agList [data-gig="${c.demo.jam}"] a.agwhen`)],
      goal: '#vAfspraak [data-b=crew] [data-crew-event]' }),
    J('leider-bandprofiel', 'leider', 'monthly', 'desk', 'Edit the profile shown by the guide, the booking service and the public page', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 5, home: 'Band → Bandpagina → Bandprofiel',
      steps: [nav('band'), tap('[data-tab=bandpagina]'), tap('#overdeband [data-bp=edit]')], goal: '#bEdit [name=region]',
      // The guide renders while the band profile and its regions are
      // still loading. Its edit action requires the current band's data.
      trigger: { kind: 'the guide listing', path: '/band/bandpagina#bandgids', steps: [tap('#tProfile [data-edit-profile]:enabled')] } }),
    J('leider-boekbaar', 'leider', 'rare', 'desk', 'Become bookable through a mediator', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Bandpagina → Boekbaar', act: true,
      steps: [nav('band'), tap('[data-tab=bandpagina]')], goal: see('Boekbaar via bemiddeling') }),
    J('leider-avond-verlopen', 'leider', 'rare', 'desk', 'Why does that evening request show no details any more? (U73)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'The past gig → Verlopen',
      start: `/afspraak/${c.expiredGig}`, steps: [], goal: '#vAfspraak [data-purged]' }),

    // ---------------- invaller (Vera, until a date) ----------------
    // K29 (UX §4ap): one list, one tick. The band's songs are the first group of the werklijst ("Voor {gig} · van {lid}").
    J('inv-learn', 'invaller', 'daily', 'phone', 'What do I have to learn before Saturday?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Oefenen → Voor {gig} · van … (the band\'s group of the one list; Vandaag → Leren voor counts it)',
      steps: [nav('oefenen')], goal: see('^Voor .+ · van|^Van de band', { in: '#prLearnG', sel: 'h3' }),
      trigger: { kind: 'gig pack link (Leren voor dit optreden)', path: gig, steps: [T('Leren voor dit optreden', { in: '#insp' })] } }),
    J('inv-learn-push', 'invaller', 'weekly', 'phone', 'A notice that songs were put on my leerlijst (U48)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'bell / push → Oefenen → Voor {gig} · van …',
      steps: [tap('#noticeBtn'), T('op je werklijst', { not: 'nav.rail' })], goal: see('^Voor .+ · van|^Van de band', { in: '#prLearnG', sel: 'h3' }) }),
    J('inv-learn-vandaag', 'invaller', 'daily', 'phone', 'The leerlijst from the start page', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Vandaag → Leren voor {gig} (counts only, links to the one list)',
      steps: [nav('vandaag')], goal: { t: 'Leren voor|Mijn werklijst', in: '#tLeren', sel: 'a' } }),
    // U96: an invaller's loop has three stations; Oefenen is her leerlijst, one tap. The line is on
    // Band → Overzicht (P0-24); Vandaag keeps the leerlijst tile.
    J('inv-loop-next', 'invaller', 'weekly', 'phone', "A glance: my three steps as invaller, and my leerlijst from there (U96; on Band → Overzicht since P0-24)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Band → Overzicht → Muziek maken (Oefenen, Spelen, Terugluisteren); Oefenen opens her leerlijst',
      steps: [nav('band')], goal: '#wLoop[data-mode=invaller] .lpst[data-step=oefenen] .lpname' }),
    J('inv-learn-gigpack', 'invaller', 'weekly', 'phone', 'From the gig to what I learn for it', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 3, home: 'the gig\'s page → Oefenen, the band\'s group',
      steps: [nav('vandaag'), T('optreden', { in: '.view.active', sel: 'a' }), T('Leren voor dit optreden', { in: '#vAfspraak' })], goal: see('^Voor .+ · van|^Van de band', { in: '#prLearnG', sel: 'h3' }) }),
    J('inv-practice-part', 'invaller', 'weekly', 'phone', 'Loop my part with the reference from the learning list', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 2,
      home: 'Vandaag → Leren voor → song title → Meespelen',
      steps: [tap('#tLeren .tmain'), T('Zomerregen', {in:'#prLearnG', sel:'li[data-learn] a[data-lesson]'})], goal: '#dkSec[aria-pressed=true]' }),
    J('inv-reference', 'invaller', 'weekly', 'phone', 'Hear the reference take of a song I learn', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Oefenen → Voor {gig} → Referentie on the song\'s row', act: true,
      steps: [nav('oefenen')], goal: { t: 'Referentie', in: '#prLearnG', sel: 'a' } }),
    J('inv-tick', 'invaller', 'weekly', 'phone', 'Tick a song as learned', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Oefenen → Voor {gig} (the one tick, the same as for her own items)', act: true,
      steps: [nav('oefenen')], goal: '#prLearnG li[data-learn] [data-done]' }),
    J('inv-one-list', 'invaller', 'daily', 'phone', 'Wat moet ik nog oefenen? All of it, in one place (K29)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Oefenen: the band\'s songs, then Mijn werklijst, one list',
      steps: [nav('oefenen')], goal: '#prLearnG ~ .prGroupH' }),
    // U98b: an older take sounds 30 cents flat against her tuned kit; she may not save it for the band, so it stays on her device.
    J('inv-take-flat', 'invaller', 'monthly', 'phone', 'Correct an old take that sounds 30 cents flat, just for me (U98b)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'The take → play → the pitch chip → Stemming van de opname → Alleen voor mij',
      noPath: 'needs a take that plays audio; covered by pitch.mjs: from the take page 4 taps at 390 and 1440 (play, the pitch chip, the fine slider, Alleen voor mij)' }),
    J('inv-set-practise', 'invaller', 'weekly', 'phone', 'Practise for the gig from its setlist (K29)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Setlijst → Oefenen (phone: ⋯ → Oefenen) → Oefenen on that gig: the band\'s group, or the gig\'s ring opened; Grepen oefenen one tap further', act: true,
      steps: [nav('vandaag'), straksSet, tap('[data-a=options]', { vp: 1440 }), objMore, tap({ t: '^Oefenen', sel: '[data-a=train],.pop [role=menuitem]' })],
      // J40: Oefenen sits beside Podium and Luisteren on the setlist (the phone's bottom bar too), not under Meer.
      alts: [[...nextSet, tap('[data-a=options]', { vp: 1440 }), objMore, tap({ t: '^Oefenen', sel: '[data-a=train],.pop [role=menuitem]' })],
        [straksSet, tap('.view.active .lplay [data-a=train]')], [...nextSet, tap('.view.active .lplay [data-a=train]')],
        // Begin hier's "De set voor …" opens the same set (J44: Straks folds under what waits for her).
        [tap('#jdBegin a[data-kind=begin_set]'), tap('[data-a=options]', { vp: 1440 }), objMore, tap({ t: '^Oefenen', sel: '[data-a=train],.pop [role=menuitem]' })]],
      goal: '.view.active .fresh [data-train-set]' }),
    J('inv-drill', 'invaller', 'weekly', 'phone', 'Drill the chords of a song I am learning (U70)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: 'Vandaag → Leren voor … → Oefenen → the trainer on the song\'s row',
      steps: [tap('#tLeren .tmain'), tap('#prLearnG li[data-learn] [data-wissel]')], goal: '.view.active .prmodes' }),
    J('inv-plan', 'invaller', 'monthly', 'phone', 'Propose a rehearsal (U49)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Agenda → the day → Plannen', act: true,
      steps: [...month, tap(`${day(c.day(5))} [data-a=day]`)], goal: '#insp .plpart [data-a=plan]' }),
    J('inv-own-edit', 'invaller', 'rare', 'phone', 'Change or delete the rehearsal I proposed (U49)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Agenda → my event → Bewerken / Verwijderen', act: true,
      steps: [...daySheet(c.veraDay, c.veraEv), manage], goal: { t: 'Bewerken', in: '#insp,.pop', sel: 'button' },
      trigger: { kind: 'my proposal (direct link)', path: `/planner/${c.veraDay.slice(0, 7)}?event=${c.veraEv}`, steps: [manage] } }),
    J('inv-gig', 'invaller', 'weekly', 'phone', 'When and where is the gig, and what is the set?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 3, home: 'the gig\'s page (K47: setlist and Draaiboek); Vandaag → Straks',
      steps: [nav('vandaag'), T('optreden', { in: '.view.active', sel: 'a' })], goal: see('Live aan de kade|Draaiboek', { in: '#vAfspraak' }) }),
    // K17 (band leader, 20 Dec 2026): the invaller rule as one list; booking the shared room is hers too.
    J('leider-venue','leider','monthly','phone','Compare room size and equipment before making a call', {
      moment:'one-hand',hands:'one',eyes:'screen',noise:'ambient',momentBudget:2,
      home:'Afspraak → Oefenruimte → Oefenruimte zoeken',start:`/afspraak/${c.veraEv}#oefenruimte`,
      steps:[tap('#afRooms [data-venue] summary')],goal:'#afRooms [data-v=call]'}),
    J('leider-room','leider','weekly','phone','Check a shared room slot from the rehearsal', {moment:'one-hand',hands:'one',eyes:'screen',noise:'ambient',momentBudget:2,home:'Afspraak → Oefenruimte',start:`/afspraak/${c.veraEv}`, steps:[],goal:'#afRooms .roomBook button'}),
    // The rehearsal is already known. Use its room list directly on desktop, or open the day actions first on a phone. Booking remains an explicit act.
    J('inv-room', 'invaller', 'monthly', 'phone', 'Book the rehearsal room for Thursday night to practise before the gig (K17)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'the rehearsal (day sheet) → Oefenruimterooster → Inplannen', act: true,
      alts: [[...upcoming, tap(`#agList [data-gig="${c.veraEv}"] .agwhen`)]],
      steps: [...daySheet(c.veraDay, c.veraEv), tap(`.plev[data-ev="${c.veraEv}"] a.plroom`, { vp: 1440 }), manage, sheetItem('Oefenruimterooster', { vp: 390 })],
      goal: { t: 'Inplannen', in: '#afRooms', sel: 'button' },
      trigger: { kind: 'the rehearsal (direct link)', path: `/planner/${c.veraDay.slice(0, 7)}?event=${c.veraEv}`, steps: [tap(`.plev[data-ev="${c.veraEv}"] a.plroom`, { vp: 1440 }), manage, sheetItem('Oefenruimterooster', { vp: 390 })] } }),
    J('lid-mediated-gig', 'lid', 'rare', 'phone', 'Check the agreed set and venue and confirm our own line on the gig', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'The gig → Voorwaarden van de avond → Mijn regel bevestigen',
      start: `/afspraak/${c.mediatedGig}`, steps: [tap('#afAgreement summary')], goal: '#afAgreement .afline.mine [data-confirm]' }),
    J('leider-card-ownfee', 'leider', 'rare', 'desk', 'Open the organiser\'s agreement card for Saturday: our fee and the times, not the other band\'s fee (K12)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'The gig → Afspraken van de avond → Jullie gage',
      start: `/afspraak/${c.mediatedGig}`, steps: [tap('#afAgreement summary')], goal: '#afAgreement #afOwnFee' }),
    J('inv-podiumplan', 'invaller', 'rare', 'phone', 'Where do we stand on stage at the gig? (K05: read and print, a lid edits)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 6, home: 'Band → Podiumplan (read-only for an invaller)',
      steps: [nav('band'), T('Podiumplan', { sel: '[data-tab=podium]' })], goal: see('doet een lid', { in: '.view.active', sel: 'p' }) }),
    J('inv-until', 'invaller', 'rare', 'desk', 'Until when am I in this band?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Leden (my row); Ik Mijn bands tile',
      steps: [nav('band'), T('^Leden', { sel: '[data-tab=leden]' })], alts: [[...ik], [nav('vandaag')]], goal: see('t/m', { in: '.view.active' }) }),
    J('inv-which', 'invaller', 'weekly', 'desk', 'Where do I still need to fill in? (U74, U99a)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Agenda → Nog jouw antwoord → the day sheet → Kom je?', act: true,
      steps: [...upcoming, tap('#agAsks [data-askday]')], goal: '#inspB .plkom [data-ans=kan]' }),
    J('inv-answer', 'invaller', 'weekly', 'phone', 'Answer availability (U99a)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'the day sheet → Kom je?', act: true,
      steps: askLine, goal: answerGoal }),
    // I09: Vandaag asks Kom je? once, the question line in Straks; the day sheet shows what is asked and who comes.
    J('inv-begin-answer', 'invaller', 'once', 'phone', 'New in the band: answer the first date I am asked for (U99a)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Straks → Kom je? → the day sheet', act: true,
      steps: [nav('vandaag'), tap('#tKom')], goal: '#inspB .plkom [data-ans=kan]' }),
    J('inv-chart', 'invaller', 'daily', 'phone', 'Open the chart of a song in the set', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, home: 'Setlijst → song',
      steps: [...nextSet, T('Zomerregen', { sel: 'a' })], alts: [[straksSet, T('Zomerregen', { sel: 'a', in: '.view.active' })],
        [tap('#jdBegin a[data-kind=begin_set]'), T('Zomerregen', { sel: 'a', in: '.view.active' })]], goal: '#sStage' }),
    // E94: a dep marks days free for dep work under the invallerlijst (Vera is on it for drums in the fixture).
    J('dep-vrij', 'invaller', 'monthly', 'phone', 'Mark days I am free for dep work, for bands looking for a stand-in (E94)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      home: 'Ik → Muzikantkaart → Invallerlijst → Vrij voor invalwerk', act: true,
      steps: [...ik, ikSec('muzikantkaart', 'Muzikantkaart')], goal: '#ivFree #ivFreeAdd:not([disabled])' }),
    J('inv-leave', 'invaller', 'rare', 'desk', 'Leave the band after the last gig', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Per band → Vertrekken', act: true,
      steps: inst('vertrekken'), goal: '[data-leave]' }),
    J('inv-fee', 'invaller', 'rare', 'desk', 'My share of the fee', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Pot (own lines)',
      steps: [nav('band'), T('^Geld', { sel: '[data-tab=pot]' })], goal: { t: 'jouw deel', in: '#potList', sel: '.potamt' } }),
    // E92: the dep's own ledger across bands; the fixture gives Vera a played gig with an invaller fee.
    J('dep-ledger', 'invaller', 'monthly', 'phone', 'Was I paid for that gig? My jobs as a stand-in, fee and paid, across bands (Invalwerk, E92)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4,
      home: 'Ik → Invalwerk (the Overzicht row beside Mijn klussen from 701 px, the section row on a phone): Nog niet betaald, one tap Betaald',
      steps: [...ik, tap('#ovDeps', { vp: 1440 }), tap('#ikSecs [data-tab=invalwerk]', { vp: 390 })], goal: '#dpOpen .dprow [data-dp=paid][aria-pressed=false]' }),

    // ---------------- aanhang (Joris) ----------------
    J('aan-binnenkort','aanhang','weekly','phone','Remind me when this release comes out',{ moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:3,home:'Scene → Luisteren → Binnenkort → Herinner me',
      prep:c.prepareReminder, steps:[nav('scene'),tap('#lsUpcoming [data-remind][aria-pressed=false]')],goal:'#lsUpcoming [data-remind][aria-pressed=true]',cleanup:c.removeReminder }),
    J('aan-luisteren-bus', 'aanhang', 'daily', 'phone', 'Start the music I follow one-handed on the bus', { moment:'glance', hands:'one', eyes:'glance', noise:'ambient', momentBudget:2, home:'Scene → Luisteren → Alles afspelen',
      steps:[nav('scene'),tap('[data-play-all]')], goal:`#recNow .np-links a[href$="/r/${c.secretID}"]` }),
    J('aan-niet-volgen','aanhang','rare','phone','Turn off release notices without leaving the band',{moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:6,home:'Scene → Je volgt de band nu → Niet meer volgen',
      prep:c.repeatAanhang, steps:[nav('scene'),tap('#scListening [data-stop-auto]')],goal:'#scListening [data-auto-again]',cleanup:c.repeatAanhang }),
    J('aan-onderweg','aanhang','weekly','phone','Keep the saved queue on this phone before the journey',{moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:3,home:'Scene → Luisteren → Jouw lijst → Bewaren voor onderweg',
      prep:c.listeningSave?.(true), steps:[nav('scene'),tap('[data-listen=lijst] [data-travel-all]')],goal:'[data-listen=lijst] [data-travel-play]:not([hidden])' }),
    J('aan-next', 'aanhang', 'weekly', 'phone', 'When do they play next?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag (aanhang start page) → Optredens', now: 'Agenda (rail); / opens Overleg',
      steps: [nav('agenda')], goal: '#gigsNext > li' }),
    J('aan-event-nonames', 'aanhang', 'monthly', 'phone', 'Visit the jam without seeing participant names', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Scene → Uitagenda → Wie komt er',
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), tap(`#scList [data-ev="${c.demo.jam}"]`)], goal: '#scWho:not(:has(#scPeople))' }),
    J('aan-rsvp', 'aanhang', 'monthly', 'phone', "Say I'm coming to a gig", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Vandaag → Te doen (RSVP)', now: 'Scene → the event', act: true,
      steps: [nav('scene'), tap('#scTabs [data-tab=agenda]'), T('Optreden · De Demoband', { sel: 'a' })], goal: see('Ik kom|kom|RSVP', { sel: 'button' }) }),
    J('aan-listen', 'aanhang', 'monthly', 'phone', 'Is there anything new to hear?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Opnames (takes Voor aanhang); Vandaag → Nieuw om te horen',
      steps: [nav('opnames')], goal: '#rList [data-id]' }),
    J('aan-chat', 'aanhang', 'weekly', 'phone', 'Chat in the Aanhang channel', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Overleg → Aanhang',
      // Overleg lands on the Inbox for aanhang too, even with one channel (U99c): predictable.
      steps: [nav('overleg'), T('^Aanhang$', { in: '#talkIndex', sel: 'b' })], goal: 'textarea' }),
    J('aan-crew', 'aanhang', 'rare', 'phone', 'Take a task at a gig', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 6, home: 'the gig → Taken', act: true,
      steps: [nav('agenda')], goal: { t: 'Klussen', sel: 'button[data-crew-event]' } }),
    // W32 (A1 3E, F3): Joris (R8), the singer's partner, the week of a gig: "where exactly, what time".
    // The aanhang Agenda shows the gig whole: address, doors, In je agenda, Kom je? and its watch link.
    J('aanhang-waar-wanneer', 'aanhang', 'monthly', 'phone', 'Where exactly and what time is the gig? (W32)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, budget: 1, maxTaps: 1,
      home: 'Agenda → the gig: the address, Deuren, In je agenda, Kom je?', now: 'asks in the group chat (the Agenda showed only the place and the start)',
      steps: [nav('agenda')], goal: { t: 'Werfkade 4', in: `#gigsNext [data-gig="${c.demo.gig}"]`, sel: '[data-gig-where]' } }),
    J('aanhang-kijken', 'aanhang', 'monthly', 'phone', 'Watch the gig I cannot make, from the Agenda (W32)', {
      liveNow: true, act: true, moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2,
      home: 'Agenda → the gig → Kijken (the night\'s watch link)', now: 'waits for the link in the group chat',
      steps: [nav('agenda')], goal: `#gigsNext a[data-gig-watch][href="${c.watchLink}"]` }),
    J('aan-unfollow', 'aanhang', 'rare', 'desk', 'Leave the band’s entourage', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Per band → Vertrekken (band menu keeps it)', now: 'band chip menu', act: true,
      steps: [tap('#bandBtn')], goal: { t: 'Uit de aanhang', in: '.pop', sel: '[role=menuitem],button' } }),

    // ---------------- a new member (Kees, just joined as lid) ----------------
    // I20 F18: the line on Vandaag offers the tour (one tap to the chapters); Zo werkt Akkoord starts on Vandaag.
    J('nieuw-rondleiding-vind', 'nieuw', 'once', 'phone', 'Find the tour on my first day', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 1, home: 'Vandaag → the line in the Kop → Rondleiding', prep: c.tourFresh,
      steps: [tap('#tourLineGo')], goal: '#tourBook [data-chapter=akkoord]' }),
    J('nieuw-rondleiding', 'nieuw', 'once', 'phone', 'Start the first chapter of the tour', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 2, home: 'Vandaag → the line → Rondleiding → Zo werkt Akkoord', prep: c.tourFresh,
      steps: [tap('#tourLineGo'), tap('#tourBook [data-chapter=akkoord]')], goal: '#appTour[data-step="akkoord.0"][data-ready] [data-next]' }),
    // I20 F12: a new member's first set, through the tour's chapter De set en het podium (Voor jou in a full band).
    J('lid-eerste-set', 'nieuw', 'once', 'phone', 'Learn the set from the tour', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 2, home: 'Vandaag → the line → Rondleiding → De set en het podium', prep: c.tourFresh,
      // On a phone the chapter opens with its wayfinder card, "Setlijsten vind je onder Meer" (M32: Setlijsten is a place under Meer).
      steps: [tap('#tourLineGo'), tap('#tourBook [data-chapter=set]')], goal: '#appTour[data-step^="set."][data-ready] [data-next], #appTour[data-step=wayfinder] .tourRing:not([hidden])' }),
    // I20 F12: the founder's song list into the band; chapter Liedjes erin ends on Nu echt with the same import.
    J('oprichter-lijst-importeren', 'leider', 'once', 'phone', 'Import the band’s song list in one go', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Liedjes → + Liedje → Hele map of zip (also the tour: Liedjes erin → Nu echt)', act: true,
      steps: [nav('liedjes'), tap('#sAdd'), menu('^Hele map of zip')], goal: '#bulkImport[open] #biDrop' }),
    // I20 F13: chapter 8 Plannen of the tour reaches Kom je? (8.3) on the band's own next date.
    J('nieuw-kom-je', 'nieuw', 'once', 'phone', 'Learn how to say whether I come, in the tour', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 4, home: 'Vandaag → the line → Rondleiding → Plannen → Kom je?', prep: c.tourFresh,
      steps: [tap('#tourLineGo'), tap('#tourBook [data-chapter=plannen]'), tap('#appTour[data-step="plannen.0"][data-ready] [data-next]'), tap('#appTour[data-step="plannen.1"][data-ready] [data-next]')],
      goal: '#appTour[data-anchor="plan-kom"][data-ready] [data-next]' }),
    J('new-first', 'nieuw', 'once', 'phone', 'First visit: what do I do first?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Begin hier (first week and recovery), Voor jou (inloggen zonder dit apparaat)',
      steps: [], goal: '#jdBegin .trow' }),
    // K54: stolen phone, back in tonight with a new invite: the earlier account comes back with
    // its passkey, password, e-mail link, 12 words or the admin's code, and this one folds into it.
    // A member recovering an account on a borrowed device needs a
    // deliberate choice of recovery method. Keep that last action counted.
    // A returning member can search for the recovery row. Keep opening the merge explanation and proving ownership separate even on a newly joined phone.
    J('new-had-account', 'nieuw', 'once', 'phone', 'I already had an account (phone stolen, joined again with a new invite)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Ik → Instellingen → Account → Ik had al een account (also in the sheet right after joining)', act: true,
      steps: [...inst('account'), tap('[data-row=return] [data-b=return]')],
      alts: [[tap('#srchBtn'), type('#srch input', 'Ik had al een account', { enter: true }), tap('[data-row=return] [data-b=return]')]],
      goal: '#returnDlg[open]:has(#rtWords[type=password]) [data-rt=phrase]',
      trigger: { kind: 'reviewing the new account', path: '/ik/account', steps: [tap('[data-row=return] [data-b=return]')] } }),
    // Begin hier per role (F16, UX §4ad): how far am I, in "n van m", and what is left, on top.
    J('lid-begin-hier-voortgang', 'nieuw', 'once', 'phone', 'How far am I with Begin hier, and what is left?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 1, home: 'Vandaag → Begin hier · lid (n van m, open rows first)',
      steps: [], goal: '#jdBegin[data-list^=lid] .bgcount' }),
    J('new-roles', 'nieuw', 'once', 'phone', 'Choose my roles', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Begin hier → Kies je rollen', act: true,
      steps: [tap('#jdBegin a[data-kind=roles]')], alts: [[...ik, tap('.ovpic')]], goal: '[data-prole]' }),
    J('new-recovery', 'nieuw', 'once', 'phone', 'Save my recovery code', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Begin hier → Account', act: true,
      steps: [tap('#jdBegin a[data-kind=recovery]')], alts: [inst('account', 'phrase')], goal: '#generate' }),
    J('new-loop', 'nieuw', 'once', 'phone', 'How does this band work, and how far is it? (U96)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Band → Overzicht → Muziek maken (each step in one line, the band in numbers)',
      steps: [nav('band')], goal: '#wLoop[data-mode=explain] .lpcall' }),
    // The ribbon owns the coming days (UX §4ag); Straks the next event with its actions, under what waits for a newcomer (J44).
    J('new-next', 'nieuw', 'weekly', 'phone', 'When is the next rehearsal?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Vandaag → the ribbon; Straks',
      steps: [nav('vandaag')], goal: '#tStraks .tmain .tv, #jdRibbon a.rev' }),
    J('new-install', 'nieuw', 'once', 'phone', 'Install Akkoord on my phone', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Ik → Instellingen (Installeren)',
      noPath: 'the install row appears only when the browser offers installation, which a headless browser never does (not measured)' }),
    J('new-start', 'nieuw', 'once', 'phone', 'Open Vandaag when I start the app', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: '`/` is Vandaag (designed, no setting)',
      steps: [], goal: '#vToday' }),
    // U80, G24: the first planner visit opens on the month and the list beside
    // it, where a row that waits for my answer is outlined and says so; no
    // change list on a first visit.
    J('new-planner-first', 'nieuw', 'once', 'phone', 'First planner visit: which days need me?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Agenda (Maand on a phone) → the list: the row marked Jouw antwoord ontbreekt (no change list on a first visit)',
      // On a phone the Planner is Agenda → Maand (U85).
      steps: [...month], goal: '#plList .plrow.asks .plans [data-ans=kan]' }),

    // ---------------- a newcomer from the invite link (U79; A2 FT-5, A1 C9) ----------------
    // These start where the newcomer starts: the link as pasted in a chat, signed out. Each arrival
    // takes a fresh personal link from the fixture's pool (a personal link works once); afterwards the
    // visitor is signed out again and the newcomer leaves the band (c.unjoin). Counted: the 16+ tick,
    // Meedoen, then Vandaag. A2 M28: Meedoen makes the passkey in the same tap where the browser can
    // (this runner has none: no -public-url), and the second-way sheet waits for the first answer.
    J('new-invite-landing', 'bezoeker', 'once', 'phone', 'The invite link: where am I, what first?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 2, who: 'R2',
      home: '/i/{code} (persoonlijk, name filled in) → 16+ → Meedoen (the passkey in the same tap) → Vandaag: Welkom in {band}, Begin hier',
      now: 'W95: 16+ → Meedoen → the second-way sheet: Later → Vandaag (3)',
      start: c.freshPersonal || '/', prep: secondWayDue, cleanup: c.unjoin,
      steps: [tap('#inbAgeBox'), tap({ t: '^Meedoen$', in: '#inbA', sel: 'button' })], goal: { t: 'Welkom in De Demoband', sel: 'h2' } }),
    // A2 FT-5: from the link in a direct message to the first real answer, Kan on the next date (budget 5).
    J('nieuw-link-tot-kan', 'bezoeker', 'once', 'phone', 'From the personal invite in a chat to my first answer: Kan on the next rehearsal', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 5, maxTaps: 5, who: 'R4', act: true,
      home: '/i/{code} → 16+ → Meedoen → Vandaag → Straks: Kom je? → Kan',
      now: 'W95: 16+ → Meedoen → Later → Kom je? → Kan (5)',
      start: c.freshPersonal || '/', prep: secondWayDue, cleanup: c.unjoin,
      steps: [tap('#inbAgeBox'), tap({ t: '^Meedoen$', in: '#inbA', sel: 'button' }), tap('#tKom')], goal: '#inspB .plkom [data-ans=kan]' }),
    // A2 M28: who joined without a passkey is asked for a second way in only after the first answer.
    J('nieuw-kan-dan-tweede-weg', 'bezoeker', 'once', 'phone', 'After my first Kan: how do I get back in if I lose my phone?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 5, maxTaps: 5, who: 'R4', act: true,
      home: '/i/{code} → 16+ → Meedoen → Kom je? → Kan → the second-way sheet opens by itself',
      start: c.freshPersonal || '/', prep: secondWayDue, cleanup: c.unjoin,
      steps: [tap('#inbAgeBox'), tap({ t: '^Meedoen$', in: '#inbA', sel: 'button' }), tap('#tKom'), tap('#inspB .plkom [data-ans=kan]')], goal: '#secondWay[open] #swPhrase' }),
    // A2 FT-1, FT-5: the group link (what Begin hier proposes to a founder) needs a lid's yes. The bandmate
    // types a name, ticks 16+ and asks; the wait screen says the lids now see it (they get the notice at once).
    J('nieuw-groepslink-vragen', 'bezoeker', 'once', 'phone', 'Ask to join with the band\'s link from the group chat, and see what happens next', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, who: 'R3',
      home: '/i/{code} (groep) → name → 16+ → Toegang vragen → the wait: the number and "De leden van de band zien je vraag nu"',
      start: c.groupInvite || '/', cleanup: c.unjoin,
      steps: [type('#inbName', 'Pim'), tap('#inbAgeBox'), tap({ t: '^Toegang vragen$', in: '#inbA', sel: 'button' })], goal: { t: 'zien je vraag nu', sel: '#inbT' } }),
    // A2 FT-9: last week's link from the group chat, opened late: what happened, who to ask, Inloggen.
    J('nieuw-oude-link', 'bezoeker', 'once', 'phone', 'An old invite link from the group chat: what now?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 1, who: 'R3',
      home: '/i/{old code} → "werkt niet meer … Vraag wie je de link stuurde" with Log in',
      now: 'only "De link is verlopen, ingetrokken of ongeldig." and Sluiten',
      start: '/i/oude-link-uit-de-groepsapp-12', steps: [], goal: { t: 'Vraag wie je de link stuurde', sel: '#inbGone' } }),
    J('new-invite-planner', 'uitgenodigd', 'once', 'phone', 'Answer the planner for the next rehearsal', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Straks → Kom je? → the day sheet (I09: Begin hier no longer asks it twice)', act: true,
      steps: [tap('#tKom')], goal: '#inspB .plkom [data-ans=kan]',
      trigger: { kind: 'invite link (the landing)', path: '/', steps: [tap('#tKom')] } }),
    J('new-invite-learn', 'uitgenodigd', 'once', 'phone', 'What do I learn? (my leerlijst)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Leren voor {gig} (the leerlijst tile, next to Begin hier)',
      steps: [tap('#tLeren .tmain')], goal: see('^Voor .+ · van|^Van de band', { in: '#prLearnG', sel: 'h3' }),
      trigger: { kind: 'invite link (the landing)', path: '/', steps: [tap('#tLeren .tmain')] } }),
    J('new-invite-set', 'uitgenodigd', 'once', 'phone', 'The set for the next gig', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Vandaag → Begin hier → De set voor {dag}',
      prep: c.unseen, steps: [tap('#jdBegin a[data-kind=begin_set]')], alts: [[straksSet]], goal: '[data-a=playall]',
      trigger: { kind: 'invite link (the landing)', path: '/', steps: [tap('#jdBegin a[data-kind=begin_set]')] } }),
    // W33 (A1 3F, F18): new before the first rehearsal, Mila wants that rehearsal's songs. Begin hier's set row is
    // the next date with a set, a rehearsal as much as a gig, and says so; it pointed to the next gig only.
    J('nieuw-eerste-repetitie', 'uitgenodigd', 'once', 'phone', 'The set of my first rehearsal, from Begin hier (W33)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 1, budget: 1,
      home: 'Vandaag → Begin hier → Bekijk de set voor de repetitie van {dag}', now: 'Begin hier pointed to the next gig only; the rehearsal\'s set: Agenda → the rehearsal → Setlijst (3)',
      prep: c.unseen, steps: [tap({ t: 'de repetitie van', sel: '#jdBegin a[data-kind=begin_set]' })], goal: '[data-a=playall]',
      trigger: { kind: 'invite link (the landing)', path: '/', steps: [tap({ t: 'de repetitie van', sel: '#jdBegin a[data-kind=begin_set]' })] } }),

    // ---------------- musicians invite musicians (SC08, DESIGN §6.4) ----------------
    // Jules knows a guitarist who is not on Akkoord: Ik → Uitnodigen, a link with a note, shared in WhatsApp.
    J('lid-invite-musician', 'lid', 'rare', 'phone', 'Invite a musician I know onto Akkoord (no band access)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Uitnodigen → Uitnodiging maken (Delen / Kopiëren)', act: true,
      steps: [...ik, ikSec('uitnodigen', 'Uitnodigen')], alts: [[nav('ik'), ikSec('uitnodigen', 'Uitnodigen')]], goal: '#ivNew button' }),
    J('visitor-second-band', 'bezoeker', 'once', 'phone', 'Sign in before accepting another band’s invitation on a new device', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: '/i/{code} → Log in → passkey or Koppel dit apparaat', act: true,
      start: c.bandInvite || '/', steps: [tap('#inbLogin')], goal: '#loginCard[open] #loginPair',
      trigger: { kind: 'a band invitation', path: c.bandInvite || '/', steps: [tap('#inbLogin')] } }),
    // E16 (DESIGN §6.1): Jules typed Lotte's name when he made the link and sent it in a private chat. She opens it
    // on her phone: her name is filled in, she ticks 16+ and Meedoen lets her in at once (no check number, no lid
    // online). The lids get a notice and may refuse for 24 hours (tiers.mjs walks the whole join and Toch weigeren).
    J('nieuw-lid-persoonlijk', 'bezoeker', 'once', 'phone', 'Join a band with the personal link a lid made for me, without waiting', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 2, who: 'R5', home: '/i/{code} (persoonlijk) → 16+ → Meedoen → in the band', act: true,
      start: c.personalInvite || '/', steps: [tap('#inbAgeBox')], goal: { t: '^Meedoen$', in: '#inbA', sel: 'button' },
      trigger: { kind: 'a personal link in a private chat', path: c.personalInvite || '/', steps: [tap('#inbAgeBox')] } }),
    // Femke gets the link in WhatsApp from Jules, opens it on her phone (signed out) and signs up; she lands on Vandaag with no band.
    J('nob-join-via-invite', 'bezoeker', 'once', 'phone', 'Sign up with a musician invite from WhatsApp (no band)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: '/i/{code} → name, 16+ → Account maken → Vandaag, the second-way sheet', act: true,
      start: c.musician || '/', steps: [type('#mjName', 'Femke'), tap('#inbAgeBox')], goal: { t: '^Account maken', in: '#inbA', sel: 'button' },
      trigger: { kind: 'a link shared in WhatsApp', path: c.musician || '/', steps: [] } }),
    // P0-40 (leader 22 Dec 2026): a musician without an account gets an open jam's link in WhatsApp and asks to play.
    J('muzikant-avond-meespelen', 'bezoeker', 'once', 'phone', 'Ask to play at an open jam from its link in WhatsApp (no account)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: '/uitagenda/{id} → Ik wil meespelen → Erbij vragen with the night', act: true,
      start: `/uitagenda/${c.regularJam}`, steps: [tap('#play')], goal: '#vAanvraag.active:has(#aqNight[data-night]) #aqSend',
      trigger: { kind: 'a link shared in WhatsApp', path: `/uitagenda/${c.regularJam}`, steps: [tap('#play')] } }),
    // P0-45 (leader 22 Dec 2026): a fan arrives from a link and finds what else is on here, from each public page.
    J('fan-van-link', 'bezoeker', 'once', 'phone', 'From a band page shared in WhatsApp, see what else is on here (no account)', { moment: 'desk', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1,
      home: '/p/{slug} → Uitagenda (the public pages link to each other)', start: `/p/${c.slug}`, steps: [tap('#doorAgenda')], goal: `.ev a[href="/uitagenda/${c.regularJam}"]`,
      trigger: { kind: 'a link shared in WhatsApp', path: `/p/${c.slug}`, steps: [tap('#doorAgenda')] } }),
    // E95: a singer-songwriter who plays alone asks for a place on the server as a solo act.
    J('solo-start', 'bezoeker', 'once', 'phone', 'Ask for a place on this server as a solo act or a duo (no account)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2, who: '2.6',
      home: '/ → Band aanvragen → Wat begin je? Solo of duo', start: '/', steps: [tap('#lndAanvraag')], goal: '#aqKind input[value=solo]',
      trigger: { kind: 'the server\'s address from a poster or a friend', path: '/', steps: [tap('#lndAanvraag')] } }),
    J('fan-van-link-start', 'bezoeker', 'once', 'phone', 'On the home page as a fan: find the gigs without an account', { moment: 'desk', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1,
      home: '/ → Erbij komen → Je bent fan → Uitagenda', start: '/', steps: [tap('#lndFanAgenda')], goal: `.ev a[href="/uitagenda/${c.regularJam}"]`,
      trigger: { kind: 'the server\'s address from a poster', path: '/', steps: [tap('#lndFanAgenda')] } }),
    J('fan-van-link-scene', 'bezoeker', 'once', 'phone', 'A Scene link without an account: see what is on', { moment: 'desk', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1,
      home: '/scene signed out → the place\'s door → Uitagenda', start: '/scene', steps: [tap('#scDoorAgenda')], goal: `.ev a[href="/uitagenda/${c.regularJam}"]`,
      trigger: { kind: 'a Scene link shared in WhatsApp', path: '/scene', steps: [tap('#scDoorAgenda')] } }),

    // ---------------- a musician without a band (Femke, oud-lid only) ----------------
    J('nob-join', 'zonderband', 'weekly', 'phone', 'How do I get into a band? (a code)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag (no-band start page) → Bij een band komen', now: 'band chip → Bij een band komen', act: true,
      steps: [tap('#bandBtn')], goal: { t: 'Bij een band komen', in: '.pop', sel: '[role=menuitem],button' } }),
    J('nob-koffie', 'zonderband', 'monthly', 'phone', 'Invite another musician to meet for coffee (J56d)', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Scene → Gids → Koffie? → Versturen', act: true,
      steps: [nav('scene'), tap('#scTabs [data-tab=gids]'), tap('#mkList [data-coffee][data-with="Marit"]')], goal: '#coffeeDlg[open] [type=submit]' }),
    J('nob-card', 'zonderband', 'monthly', 'desk', 'Edit my Muzikantkaart', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Ik → Muzikantkaart',
      // In no band Ik keeps its tab in the slim bar.
      steps: [...ik, ikSec('muzikantkaart', 'Muzikantkaart')], alts: [[nav('ik'), ikSec('muzikantkaart', 'Muzikantkaart')]], goal: '#mkOn' }),
    J('nob-channel', 'zonderband', 'monthly', 'phone', 'Write an update for my listeners and choose who can read it', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Ik → Muzikantkaart → Eigen werk → Mijn berichten → Bericht plaatsen (P0-30: the card by moment)', act: true,
      steps: [...ik, ikSec('muzikantkaart', 'Muzikantkaart'), tap('#mkTabs [data-mktab=eigenwerk]')], alts: [[nav('ik'), ikSec('muzikantkaart', 'Muzikantkaart'), tap('#mkTabs [data-mktab=eigenwerk]')]],
      goal: '#mkChannel #mkCompose:has(select[name=audience]) textarea[name=body]' }),
    J('nob-card-delete', 'zonderband', 'rare', 'desk', 'Tidy up: delete my Muzikantkaart but keep my own recordings (K14)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Muzikantkaart → Kaart verwijderen… (the dialog names what goes; the own recordings stay)', act: true,
      // In no band Ik keeps its tab in the slim bar.
      steps: [...ik, ikSec('muzikantkaart', 'Muzikantkaart')], alts: [[nav('ik'), ikSec('muzikantkaart', 'Muzikantkaart')]], goal: '#mkDelete' }),
    J('nob-prikbord', 'zonderband', 'weekly', 'phone', 'Browse the Prikbord', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Voor jou in de Scene → Prikbord',
      steps: [T('^Voor jou in de Scene', { in: '.view.active', sel: 'a' }), tap('#scTabs [data-tab=prikbord]')], goal: '#pkList [data-post], #pkEmpty' }),
    // J42: Bord and the filters are kept on the device; picking Bord is a one-time act, the next visit opens as Bord.
    J('lid-prikbord-bord', 'lid', 'weekly', 'phone', 'Look at the Prikbord as a board (kept for next time)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Scene → Prikbord → Bord', act: true,
      steps: [nav('scene'), T('^Prikbord$', { sel: '[data-tab=prikbord]' })], goal: '#pkViews [data-mode=bord]' }),
    J('nob-invallerlijst', 'zonderband', 'rare', 'desk', 'Be on the invallerlijst', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Muzikantkaart → Invallerlijst', act: true,
      // In no band Ik keeps its tab in the slim bar.
      steps: [...ik, ikSec('muzikantkaart', 'Muzikantkaart')], alts: [[nav('ik'), ikSec('muzikantkaart', 'Muzikantkaart')]], goal: '[data-inst=gitaar]' }),
    J('nob-takeaway', 'zonderband', 'rare', 'desk', 'Download what I took along', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Vandaag → Afscheid tile', act: true,
      steps: [], goal: '#tAfscheid .tmain' }),
    J('nob-farewell-recordings', 'zonderband', 'rare', 'desk', 'Find my private library after leaving a band (U37)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Vandaag → Afscheid → Mijn opnames',
      steps: [tap('#tAfscheid .tmain'), tap('#byeOwn')], goal: '#ownRecs [data-rec] ak-preview' }),
    // J36: adding a recording stays available after leaving.
    J('muzikant-waar-spelen', 'zonderband', 'weekly', 'phone', 'Find an evening with space for my instrument', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Scene → Voor jou → De maat van de scene',
      steps: [nav('scene')], goal: '#scWeek .scene-measure a[data-spot]' }),
    J('nob-demo', 'zonderband', 'monthly', 'phone', 'Share a personal demo from Vandaag', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Vandaag → Iets uitbrengen → Bestand → file → Uitbrengen', fold:true, cleanup:c.cleanupDemo,
      steps:[...demoFile,tap('#relDlg[open]:has([name=aud][value=scene]:checked) #relSave:enabled')],goal:see('Zondagmiddag',{sel:'#relDone[open] h3'}) }),
    J('nob-demo-openbaar','zonderband','rare','phone','Share a demo and open a public musician page with one agreement',{
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:6, home:'Vandaag → Iets uitbrengen → Bestand → file → Openbaar → agreement → Uitbrengen', fold:true, cleanup:c.cleanupDemo,
      steps:[...demoFile,tap('#relDlg label:has([name=aud][value=public])'),tap('#relDlg [name=rights]'),tap('#relDlg[open]:has([name=rights]:checked) #relSave:enabled')],goal:see('Zondagmiddag',{sel:'#relDone[open] h3'}) }),
    // A personal video needs an explicit declaration, also when the musician starts at Mijn opnames.
    J('nob-live-uitgave', 'zonderband', 'monthly', 'phone', 'Release my own video without joining a band', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 5, home: 'Vandaag → Iets uitbrengen → Video → Eigen werk → Uitbrengen', act: true,
      steps: [tap('#tDemo [data-demo]'),tap('#releaseStart [data-source=video]'),tap('#releaseStart [data-row]'),tap('#relDlg label:has([name=own][value=own])')],
      trigger: { kind: 'reviewing my own videos without a band', path: '/ik/opnames', steps: [tap('#ownVideos [data-archive-action=release]'),tap('#relDlg label:has([name=own][value=own])')] },
      goal: '#relDlg[open]:has([name=aud]:checked) #relSave:enabled' }),
    J('nob-own-recordings', 'zonderband', 'rare', 'desk', 'Where do my own recordings go now I have no band? Add one (U36)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Overzicht → Mijn opnames → Opname toevoegen', act: true,
      steps: [...ik, tap('#ovOwn .tmain', { vp: 1440 }), tap('#ikSecs [data-tab=opnames]', { vp: 390 })], goal: '#ownAdd' }),
    // E93 (C21): weeks after the end, a dep looks up the own notes they wrote on the old band's songs.
    J('dep-notes', 'zonderband', 'monthly', 'phone', 'My own notes on a band\'s songs, after I stopped playing there (E93)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, who: 'R5',
      home: 'Ik → Overzicht → Mijn notities (also Afscheid → Mijn notities)',
      steps: [...ik, tap('#ovNotes .tmain', { vp: 1440 }), tap('#ikSecs [data-tab=aantekeningen]', { vp: 390 })], goal: see('rustig inzetten', { sel: '#ikNotes [data-kn-item=note]' }) }),
    J('nob-request', 'zonderband', 'rare', 'desk', 'Start a band of my own', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'band chip → Nieuwe band beginnen', act: true,
      steps: [tap('#bandBtn'), menu('Nieuwe band beginnen')], goal: 'dialog.dlg[open] input' }),
    J('nob-contact', 'zonderband', 'weekly', 'phone', 'Answer a request from my musician card with no band', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Te doen → Inbox → Verzoeken', act: true,
      steps: [tap('#vToday a[data-kind=contact]')], goal: '#talkIndex #pvIn [data-pv=accept]',
      trigger: { kind: 'the contact request on Vandaag', path: '/', steps: [tap('#vToday a[data-kind=contact]')] } }),
    J('nob-asked', 'zonderband', 'weekly', 'phone', 'A band asks me to stand in: can I? (U35)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Te doen → the question with Kan', act: true,
      steps: [tap('#vToday a[data-kind=invaller]')], goal: '#ivQs .ivq:has([data-iv-offer]):has([data-iv=niet]) [data-iv=kan]',
      trigger: { kind: 'the Te doen row on Vandaag', path: '/', steps: [tap('#vToday a[data-kind=invaller]')] } }),
    J('nob-replies', 'zonderband', 'weekly', 'phone', 'Did anyone answer my card or post?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Te doen', now: 'Overleg → Inbox',
      steps: [nav('overleg')], alts: [[nav('overleg'), tap('a[href="/overleg/inbox"]')]], goal: '#talkIndex .jcard' }),

    // ---------------- a member of two bands (Anna) ----------------
    J('two-week', 'tweebands', 'weekly', 'phone', "What's on this week in both bands?", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → dagstrook (both bands, U58)',
      steps: [nav('vandaag')], alts: [[tap('#bandBtn'), menu('Mijn agenda: al je bands')]], goal: { t: 'Koperkapel|De Demoband', in: '#jdRibbonNext,#jdRibbon', sel: 'p,a,small' } }),
    J('two-clash', 'tweebands', 'weekly', 'phone', 'Do my bands clash in the coming weeks?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Ik → Mijn agenda (by week, clashes marked)',
      steps: [...ik, ikSec('agenda', '^Mijn agenda')], alts: [[tap('#bandBtn'), menu('Mijn agenda: al je bands')]], goal: '.view.active .agWeek .agList li, .view.active .agWeek .aglchip' }),
    // A coach of eight bands (E97, C25): ten minutes before band five's slot, what did they do since last week?
    // Vandaag's Coaching tile lists every coached band with its news and next date; the row opens it.
    J('coach-acht', 'coach', 'weekly', 'phone', 'A coach of eight bands: what is new in band five before its slot? (E97)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, who: '2.26',
      home: 'Vandaag → Coaching → the band (its newest take, else what is new)', act: true,
      steps: [nav('vandaag')], goal: `#tCoach [data-coach="${c.coachBand || 'none'}"]` }),
    // Anna founded Koperkapel a month ago and is its only member: Begin hier · oprichter stays, with no term (F16, UX §4ad).
    J('oprichter-begin-hier', 'tweebands', 'weekly', 'phone', 'The band I started: what is left to set up, and how far am I?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Koperkapel → Vandaag → Begin hier · oprichter (n van 6)',
      steps: [tap('#bandBtn'), menu('Koperkapel'), nav('vandaag')], goal: '#jdBegin[data-list=founder] .bgcount' }),
    J('two-switch', 'tweebands', 'daily', 'phone', 'Switch to my other band', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'band chip', act: true,
      steps: [tap('#bandBtn')], goal: { t: 'Koperkapel', in: '.pop', sel: '[role=menuitem],button' } }),
    // The player chooses the combined agenda, then a named band and day. An answer must not silently apply to both bands. From the agenda it is two taps.
    J('two-answer', 'tweebands', 'weekly', 'phone', 'Answer availability in both bands', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Ik → Mijn agenda → Nog jouw antwoord → Kom je? (all bands)', act: true,
      steps: [tap('#bandBtn'), menu('Mijn agenda: al je bands'), otherBandAsk],
      trigger: { kind: 'two bands waiting in my personal agenda', path: '/ik/agenda', steps: [otherBandAsk] },
      goal: `#inspB .plkom[data-ev="${c.koperAsk}"][data-part="avond"] [data-ans=kan]` }),
    // J38 (band leader, 20 Dec 2026): another band sees only "bezet"; per band Anna may show its name.
    J('two-busy-name', 'tweebands', 'rare', 'desk', 'Does my other band see where I am busy?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Contact en blokkeren → Bezet bij je andere bands',
      steps: inst('privacy', 'pvBusy'), goal: '#pvBusy input[data-busy-member]' }),
    J('two-roles', 'tweebands', 'rare', 'desk', 'Do I have the same roles in both?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Jij in {band}',
      steps: [...ik, tap('.ovpic')], goal: '[data-prole]' }),

    // ---------------- server admin (Noor) ----------------
    // The goals are the answer itself (P1), never the tab picker or a notice: the request rows, a
    // report card, the backup strip, the machine cards, the plan picker, the mediator switch.
    J('adm-attention', 'admin', 'weekly', 'desk', 'Does the server need me?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Beheer → Overzicht, first (a line on Vandaag)',
      steps: [tap('#admBtn')], goal: '#admAttention h3' }),
    // E18: the first evening at the desk after `docker compose up`. One tap from the lock: what this server
    // still needs (Basis: address, HTTPS, proxy, contact, backup), each item with its own step; the
    // Uitbreidingen are optional. Machines and video stay out of sight on one box.
    J('beheer-eerste-dag', 'admin', 'once', 'desk', 'I just installed the server: what does it still need before the bands use it?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 2,
      home: 'Beheer → Overzicht → Server inrichten → Basis', steps: [tap('#admBtn')], goal: '#admSetup [data-journey=basis] [data-item="Naam en contact"]' }),
    // E19: one box, no second machine. Basis says the backup is missing; its own step leads to the
    // Back-up card, where the operator types the folder of the USB disk or NAS share and uses it.
    J('beheer-backup-map', 'admin', 'once', 'desk', 'Back up the database, recordings and media to the USB disk on this server', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      home: 'Beheer → Overzicht → Basis → Back-up instellen → Map gebruiken', act: true,
      steps: [tap('#admBtn'), tap('#admSetup [data-journey=basis] [data-item="Back-up"] [data-item-action]')],
      alts: [[tap('#admBtn'), ...admTab('bewaken')]], goal: '#admBackup [data-folder-form] [data-folder-use]' }),
    // E57: Beheer by name on a phone, not only the lock icon: the avatar menu row, or Vandaag's tile that stays on a quiet day.
    J('adm-find', 'admin', 'weekly', 'phone', 'Where is Beheer? (the lock says nothing)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 2, home: 'Avatar menu → Beheer; Vandaag → Beheer tile',
      steps: [...who, menu('Beheer')], alts: [[nav('vandaag'), tap('#wBeheer [data-role=admin]')]], goal: '#admAttention h3' }),
    J('adm-admission', 'admin', 'rare', 'phone', 'Suspicious invitations are spreading. Find the pause control before investigating the queue', {
      moment:'glance', hands:'one', eyes:'glance', noise:'quiet', momentBudget:3, home:'Beheer → Toelaten → Pauzes',
      steps:[tap('#admBtn'), ...admTab('toelaten'), tap('[data-jump=admPauses]')], goal:'#admPauses [data-pause=invites] [name=on]' }),
    // Connecting a provider is a desk task. The phone needs an extra tap to open the section picker. Keep server-wide video credentials inside Inrichten.
    J('adm-frameworks', 'admin', 'once', 'desk', 'Connect the server video provider and verify its account', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Inrichten → Video en live',
      steps:[tap('#admBtn'), ...admTab('inrichten'), tap('.admsubs [data-view=video]')], goal:'#fwEndpoint',
      trigger:{kind:'configuring server services',path:'/beheer?tab=inrichten',steps:[tap('.admsubs [data-view=video]')]} }),
    // This operator is setting up server keys, distinct from a musician linking an account. The compact section picker takes two taps on a phone.
    J('adm-spotify', 'admin', 'once', 'desk', 'Set up Spotify for the server and see where to enable account links', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Inrichten → Spotify',
      steps:[tap('#admBtn'), ...admTab('inrichten'), tap('.admsubs [data-view=spotify]')], goal:'#admSpotifyKeys [name=spotify_id]',
      trigger:{kind:'configuring server services',path:'/beheer?tab=inrichten',steps:[tap('.admsubs [data-view=spotify]')]} }),
    J('adm-agenda', 'admin', 'rare', 'desk', 'Check whether public events can appear on the server agenda', {
      moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Publiek → Agenda',
      steps:[tap('#admBtn'), ...admTab('publiek'), tap('.admsubs [data-view=agenda]')], goal:'#admAgenda [name=agenda]' }),
    // K54: the last resort when someone has no way in at all: a return code, 72 hours, stoppable only with a credential.
    J('adm-recover', 'admin', 'rare', 'desk', 'Someone has no way in at all: give a return code', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Mensen → the account → Terugzetcode…', act: true,
      steps: [tap('#admBtn'), ...admTab('mensen')], goal: '#admAccts [data-recover]' }),
    J('adm-chain', 'admin', 'rare', 'desk', 'Trace who invited someone and review the branch', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Mensen → Keten',
      steps: [tap('#admBtn'), ...admTab('mensen'), tap('.admsubs [data-view=keten]')], goal: '#admChain [data-chain] summary' }),
    J('adm-request', 'admin', 'weekly', 'desk', 'Decide on a musician request', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Beheer → Overzicht → Aanvragen van muzikanten', act: true,
      steps: [tap('#admBtn'), tap('#admAttention [data-attn=musicians]')], goal: '#admReqs [data-musician][data-approve]' }),
    J('adm-requests', 'admin', 'monthly', 'desk', 'Approve a band request', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Beheer → Toelaten → Aanvragen',
      steps: [tap('#admBtn'), tap('#admAttention [data-attn=requests]')], alts: [[tap('#admBtn'), ...admTab('toelaten')]],
      goal: '#admReqs [data-req] [data-approve]' }),
    J('adm-reports', 'admin', 'rare', 'desk', 'Handle a report (Meldingen)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Moderatie → Meldingen',
      steps: [tap('#admBtn'), tap('#admAttention [data-attn=reports]')], alts: [[tap('#admBtn'), ...admTab('moderatie')]], goal: '[data-report-card] [data-act]' }),
    J('adm-backup', 'admin', 'rare', 'desk', 'Check the backups / restore', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Bewaken → Back-up',
      steps: [tap('#admBtn'), tap('#admAttention [data-attn^=backup]')], alts: [[tap('#admBtn'), ...admTab('bewaken')]], goal: '#admBackup .admstrip' }),
    J('adm-health', 'admin', 'monthly', 'desk', 'Is the server healthy: backup strip and disk meters (U67)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Beheer → Bewaken',
      steps: [tap('#admBtn'), ...admTab('bewaken')], goal: '#admDisks' }),
    J('adm-policy-hosts', 'admin', 'rare', 'desk', 'Check outgoing destinations while reviewing the privacy statement', {moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:6, home:'Beheer → Publiek → Beleid',
      steps:[tap('#admBtn'),...admTab('publiek'),tap('.admsubs [data-view=beleid]'),tap('[data-policy-hosts] summary')], goal:'[data-policy-hosts][open] code' }),
    J('adm-machines', 'admin', 'rare', 'desk', 'Link a machine', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Machines',
      steps: [tap('#admBtn'), ...admTab('machines')], goal: '[data-machine-add]:enabled' }),
    // The operator must enter Machines and start adding one to see the disk grant. On a phone the first tap opens the picker. Never grant a folder on entry.
    J('adm-machine-folders', 'admin', 'once', 'desk', 'Find the disk grant before installing a machine', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Machines → Machine toevoegen',
      steps:[tap('#admBtn'), ...admTab('machines'), tap('[data-machine-add]:enabled')], goal:'dialog[open] [data-grant-intro]',
      trigger:{kind:'installing a machine',path:'/beheer?tab=machines',steps:[tap('[data-machine-add]:enabled')]} }),
    // A machine on another network (E66): with the link port closed, Machine toevoegen says how to open it on a LAN, WireGuard or Tailscale address, without a deploy script. The open dialog's reachability test is in machines.mjs (J6).
    J('adm-machine-reach', 'admin', 'once', 'desk', 'Find how a machine on another network reaches this server', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Machines → Machine toevoegen',
      // The listener is on (as on a server with machines): the code's dialog tests the route from the other network.
      steps:[tap('#admBtn'), ...admTab('machines'), tap('[data-machine-add]:enabled'), type('dialog[open] [name=name]', 'zolder'), tap('dialog[open] [data-make]')], goal:'dialog[open] [data-reach] [data-reach-test]' }),
    // E67: an operator with a GPU host adds it for Sporen without a checkout: the NVIDIA box, Ook Sporen maken, and the one-time models line.
    J('adm-gpu-machine', 'admin', 'once', 'desk', 'Add a GPU host that makes Sporen, from the published image', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:7, home:'Beheer → Machines → Machine toevoegen',
      steps:[tap('#admBtn'), ...admTab('machines'), tap('[data-machine-add]:enabled'), type('dialog[open] [name=name]', 'zolder'), tap('dialog[open] [data-make]'), tap('dialog[open] [name=parts]')],
      goal:'dialog[open] [data-models-route]:not([hidden]) code',
      trigger:{kind:'a GPU host to add',path:'/beheer?tab=machines',steps:[tap('[data-machine-add]:enabled'), type('dialog[open] [name=name]', 'zolder'), tap('dialog[open] [data-make]'), tap('dialog[open] [name=parts]')]} }),
    J('adm-video-delivery', 'admin', 'rare', 'desk', 'Check the playback choice for members separately from the location of the original', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Machines → Video’s → Afspelen voor leden',
      steps:[tap('#admBtn'), ...admTab('machines'), tap('[data-video-settings]')], goal:'#admVideo[open] [name=delivery]' }),
    J('adm-video-placement', 'admin', 'rare', 'desk', 'Choose where video originals live before reviewing a move', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Machines → Bewaren → Video’s',
      steps:[tap('#admBtn'), ...admTab('machines'), tap('[data-video-settings]')], goal:'#admVideo[open] [name=policy]' }),
    J('adm-move-review', 'admin', 'rare', 'desk', 'Find the catalogue location and the machine responsible before moving it', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'Beheer → Machines → Catalogus',
      steps:[tap('#admBtn'), ...admTab('machines')], goal:'#admMachineCards [data-row="class:catalogue"] #admCatWhere' }),
    J('adm-storage', 'admin', 'once', 'desk', 'Check permanent audio and the playback cache before changing storage', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Beheer → Machines → Verplaatsen',
      steps: [tap('#admBtn'), ...admTab('machines')], goal: '#admMove #admStorage [data-durable]' }),
    J('adm-failed-jobs', 'admin', 'rare', 'desk', 'See what failed on a machine and retry it (Taken, M13)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Bewaken → Taken',
      steps: [tap('#admBtn'), ...admTab('bewaken'), tap('.admsubs [data-view=taken]'), tap('#admJobs [data-view=failed]')], goal: '#admJobs[data-view=failed] [data-view=failed][aria-pressed=true]',
      trigger: { kind: 'Overzicht: Mislukte verwerking', path: '/beheer?tab=bewaken&view=taken&focus=admRuns&jobs=failed' } }),
    J('adm-plan', 'admin', 'rare', 'desk', "Change a band's plan", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Bands → the band',
      steps: [tap('#admBtn'), ...admTab('bands'), tap({ t: 'De Demoband', in: '#admBands', sel: 'a' })], goal: '.admbandplan select[data-plan]' }),
    J('adm-mediator', 'admin', 'rare', 'desk', 'Make someone a bemiddelaar', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Mensen → Accounts',
      steps: [tap('#admBtn'), ...admTab('mensen')], goal: '#admAccts [data-mediator]' }),
    J('adm-broadcast', 'admin', 'rare', 'desk', 'Put a notice for everyone', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Publiek',
      steps: [tap('#admBtn'), ...admTab('publiek')], goal: '#admNotice' }),
    // The operator's moments (K06): the server calls the admin, and the notice opens the answer.
    J('adm-call-request', 'admin', 'weekly', 'phone', 'A founder is waiting: the band request reaches me with Akkoord closed', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Beheer → Toelaten → Aanvragen (a notice: bell, push, e-mail)',
      steps: [tap('#noticeBtn'), T('bandaanvraag wacht', { in: '#insp' })], goal: '#admReqs [data-req] [data-approve]',
      trigger: { kind: 'push (Serverpunten)', path: '/beheer?tab=toelaten&view=aanvragen&category=open&focus=admReqs' } }),
    J('adm-call-report', 'admin', 'weekly', 'phone', 'A member reported a post: it reaches me', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Beheer → Moderatie → Meldingen (a notice)',
      steps: [tap('#noticeBtn'), T('melding wacht', { in: '#insp' })], goal: '[data-report-card] [data-act]',
      trigger: { kind: 'push (Serverpunten)', path: '/beheer?tab=moderatie&view=meldingen&category=open&focus=admReports' } }),
    J('adm-call-backup', 'admin', 'weekly', 'phone', 'The backup is missing or went stale: it reaches me', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Beheer → Bewaken → Back-up (a notice)',
      steps: [tap('#admBtn'), tap('#admAttention [data-attn^=backup]')], goal: '#admBackup .admstrip',
      trigger: { kind: 'push (Serverpunten)', path: '/beheer?tab=bewaken&focus=admBackup' } }),
    J('adm-call-disk', 'admin', 'weekly', 'phone', 'The disk is filling up: it reaches me', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Beheer → Bewaken → Schijfruimte (a notice)',
      steps: [tap('#admBtn'), ...admTab('bewaken')], goal: '#admDisk-db',
      trigger: { kind: 'push (Serverpunten)', path: '/beheer?tab=bewaken&focus=admDisk-db' } }),
    J('adm-call-machine', 'admin', 'weekly', 'phone', 'A machine went offline: it reaches me', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: 'Beheer → Machines (a notice)',
      steps: [tap('#admBtn'), ...admTab('machines')], goal: '#admMachSummary',
      trigger: { kind: 'push (Serverpunten)', path: '/beheer?tab=machines&focus=admMachSummary' } }),
    J('adm-plein', 'admin', 'rare', 'desk', 'Create a plein', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Beheer → Moderatie → Pleinen',
      steps: [tap('#admBtn'), ...admTab('moderatie'), tap('[data-view=pleinen]')], goal: '#admPlein' }),

    // J61: an operator who plays in no band on the server (Olaf). The admin flag alone opens Beheer:
    // the lock is in the top bar of the no-band Vandaag, and a waiting request is one more tap.
    J('adm-no-band', 'beheerzonderband', 'monthly', 'desk', 'I run the server but play in no band on it: handle a band request', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Beheer → Toelaten → Aanvragen (the top bar lock on the no-band Vandaag)',
      steps: [tap('#admBtn'), tap('#admAttention [data-attn=requests]')], alts: [[tap('#admBtn'), ...admTab('toelaten')]],
      goal: '#admReqs [data-req] [data-approve]' }),

    // ---------------- plein moderator (Finn) ----------------
    // Discover questions in Scene. A musician returning to a known subject can
    // search by title. A joined plein's conversation also lives in Overleg.
    // The musician remembers the title. Check that the exact topic wins over the Instrument setting, which also matches all four words.
    J('lid-topic-read', 'lid', 'weekly', 'phone', 'Find the question about bass strings after practice', {
      moment: 'glance', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Pleinen → the topic or Zoeken by title', steps: [...pleinen, utrechtPlein, tap('#plTopics a')], alts: [bassQuestion], goal: see('Welke snaren klinken warm', { in: '#tConv' }),
      trigger: { kind: 'the plein', path: `/scene/plein/${c.plein}`, steps: [tap('#plTopics a')] } }),
    J('lid-topic-new', 'lid', 'monthly', 'phone', 'Ask the musicians a question without waiting for approval', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      home: 'Scene → Pleinen → Nieuw onderwerp', steps: [...pleinen, tap('#plNew')], goal: '#plStart input[name=title]' }),
    // From the exact-title search the player can quote the opening question in one more tap. The chip verifies the quote, not just focus in the editor.
    J('lid-topic-reply', 'lid', 'weekly', 'phone', 'Quote a question from the topic in my reply', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Pleinen → the topic or Zoeken by title → Antwoorden',
      steps: [...pleinen, utrechtPlein, tap('#plTopics a'), ctx('#tConv li[data-c] .cvmb'), T('^Antwoorden', { in: '.ctx', sel: 'button' })],
      alts: [[...bassQuestion, tap('#tConv li[data-c] [data-a=reply]')]],
      goal: see('Welke snaren klinken warm', { in: '#tConv', sel: '.cvchip:has([data-a=noreply])' }),
      trigger: { kind: 'the open topic', path: `/scene/onderwerp/${c.topic}`, steps: [tap('#tConv li[data-c] [data-a=reply]')] } }),
    // A member returns through Overleg or the list of joined forums. Read an actual message in the intended forum.
    J('lid-plein', 'lid', 'daily', 'phone', 'Read what is said in a plein', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, home: 'Scene → Pleinen → the joined plein, also linked from Overleg',
      steps: [...pleinen, utrechtPlein], alts: [[nav('overleg'), tap(`#talkIndex a[href$="/scene/plein/${c.plein}"]`)]],
      trigger: { kind: 'the forum list', path: '/scene/pleinen', steps: [utrechtPlein] },
      goal: see('PA te leen', { in: '#vScene.active #tConv', sel: 'p,div,span' }) }),
    // The moderator can search by title, then choose the action and supply a reason. Keep the decision separate from opening an answered question.
    J('mod-topic', 'moderator', 'monthly', 'phone', 'Explain why I am closing an answered question', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Scene → Pleinen → the topic → Op slot', goal: '#plModerate input[name=reason]',
      steps: [...pleinen, utrechtPlein, tap('#plTopics a'), tap('#plTopicMenu'), T('^Op slot', { in: '.ctx', sel: 'button' })],
      alts: [[...bassQuestion, tap('#plTopicMenu'), T('^Op slot', { in: '.ctx', sel: 'button' })]],
      trigger: { kind: 'the open topic', path: `/scene/onderwerp/${c.topic}`, steps: [tap('#plTopicMenu'), T('^Op slot', { in: '.ctx', sel: 'button' })] } }),
    J('mod-plein', 'moderator', 'weekly', 'desk', 'Open the plein I moderate', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Scene → Pleinen',
      steps: [...pleinen], goal: see('Utrecht', { in: '.view.active' }) }),
    // E63: a report about my plein reaches me, its moderator. The bell opens Meldingen at once,
    // with the short guide on top; from the Scene it is the plein's Meldingen button.
    J('mod-report', 'moderator', 'monthly', 'phone', 'Someone reported a message in my plein: look at it and decide', {
      moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      home: 'the bell → the plein → Meldingen (also Scene → Pleinen → the plein → Meldingen)',
      steps: [...pleinen, utrechtPlein, tap('#plReportsBtn')], goal: '#plReports [data-plrep] [data-rep-act=hide]',
      trigger: { kind: 'the bell (a report waits)', path: `/scene/plein/${c.plein}#meldingen` } }),
    // U56 #20: the pleinen's quiet hours and weekly overview moved from the pleinen list to Instellingen.
    ...[
      ['leider-support', 'Ask for an opening band when announcing the gig', 'support'],
      ['leider-promo', 'Tell followers about a confirmed gig from home', 'followers'],
      ['leider-plein-promo', 'Choose to tell a plein about the gig', 'promo'],
      ['leider-plein-openbaar', 'See who can read the announcement and make it public', 'public'],
    ].map(([id,title,field]) => J(id, 'leider', 'monthly', 'desk', title, {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4,
      home: 'Agenda → Komend → confirmed gig → Laten weten', trigger: promoTrigger(field),
      steps: [...upcoming,
        tap(`#agList [data-gig="${c.announcedGig}"] .agwhen`),
        tap('#vAfspraak.active .objtool[aria-label="Laten weten"]', { vp: 390 }),
        tap(`#vAfspraak.active [data-a=announce][data-id="${c.announcedGig}"]`, { vp: 1440 }), ...chooseAudience(field)],
      goal: field==='public' ? '#gigAnnounce [name=audience][value=public]' : `#gigAnnounce [name=${field}]` })),
    J('mod-rust', 'moderator', 'rare', 'desk', 'Quiet hours for all notifications', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Ik → Instellingen → Meldingen instellen',
      steps: inst('meldingen', 'pleinrust'), goal: '#plPrefs' }),
    J('mod-slow', 'moderator', 'rare', 'desk', 'Slow mode or the plein log', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'the plein → its menu', act: true,
      steps: [...pleinen, utrechtPlein], goal: { sel: 'select', t: '30 seconden' } }),

    // ---------------- bemiddelaar (Marit) ----------------
    J('med-queue', 'bemiddelaar', 'weekly', 'desk', 'Which requests wait for me?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Bemiddeling (a tile on Vandaag)',
      steps: [nav('bemiddeling')], goal: 'button.mq[data-req]' }),
    J('med-request', 'bemiddelaar', 'weekly', 'desk', 'Open a request and ask bands', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Bemiddeling → the request',
      steps: [nav('bemiddeling'), T('Houten', { in: '.view.active', sel: 'a,button,li,[data-req]' })], goal: '#medCalled' }),

    // W27 (S97 §1 row 12; A1 F22): a mediator in no band (tier geen) has no rail and no Meer; the avatar is
    // the door on every page, as for Beheer. Olaf mediates for this journey only.
    J('bem-zonder-band', 'beheerzonderband', 'weekly', 'phone', 'A mediator in no band: which requests wait for me?', { who: 'R18', moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3,
      home: 'avatar → Bemiddeling (also the Vandaag role line)', prep: c.olafMediates, cleanup: c.olafMediatesOff,
      start: '/ik', steps: [...who, menu('^Bemiddeling')], goal: 'button.mq[data-req]' }),
    J('med-needs', 'bemiddelaar', 'weekly', 'desk', 'What does this evening still need? (places to fill, U67)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Bemiddeling → the request',
      steps: [nav('bemiddeling'), T('Houten', { in: '.view.active', sel: 'a,button,li,[data-req]' })], goal: '#medSlots' }),

    // ---------------- organiser (Olga, no account) ----------------
    // A first request: the organiser with a code on this device (Olga) sees its status instead of the form.
    J('org-request', 'bezoeker', 'rare', 'desk', 'Ask for bands for an evening', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: 'R13', home: '/avond (from a link on /uitagenda or a band page, U52)',
      start: '/uitagenda', steps: [tap('#avond')], goal: '#avForm' }),
    J('org-status', 'organisator', 'weekly', 'phone', 'How is my request doing?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: '/avond with the code on this device',
      start: '/avond', steps: [], goal: '#avState' }),
    J('org-next', 'organisator', 'rare', 'phone', 'Another evening under my private code', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'/avond → Nieuwe aanvraag',
      start:'/avond', steps:[tap('[data-q=new]')], goal:'#avForm' }),
    J('org-transfer', 'organisator', 'rare', 'desk', 'Hand over requests to the next committee', { moment:'desk', hands:'both', eyes:'screen', noise:'quiet', momentBudget:4, home:'/avond → Aanvragen overdragen',
      start:'/avond', steps:[tap('#avOffer summary')], goal:'[data-q=offer]' }),
    // W34 (A1 3G, F19): Olga also asked a band directly on its page; the band answered, made it a gig and shared
    // the agreement. Her status page ends at that agreement, with her line to confirm.
    J('org-aanvraag-tot-optreden', 'organisator', 'rare', 'phone', 'I asked a band directly: did they answer, is it a gig, and can I confirm the agreement?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, who: 'R13', act: true,
      home: '/avond → Je vraag aan de band → the agreement → Bevestigen', start: '/avond', steps: [tap('[data-q=vraag]')], goal: '.afcard.direct [data-confirm]' }),
    J('org-delete', 'organisator', 'rare', 'phone', 'Delete my request and my contact details (U39)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: '/avond → Aanvraag verwijderen', act: true,
      start: '/avond', steps: [tap('[data-q=delete]')], goal: '[data-q=delyes]' }),

    // ---------------- signed-out visitor ----------------
    J('vis-instagram','bezoeker','rare','phone','Play a release from a story and ask the band a question',{
      moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:6,act:true,home:'Public release → Luisteren → Vraag de band',
      start:`/p/${c.slug}/r/${c.secretID}`,steps:[tap({sel:'#listen button',trusted:true}),tap('#ask')],goal:'#vraag textarea' }),
    // S84 (A1 F5): a fan on a release from a story follows the band by mail; the account door is
    // only for people who have one (fans cannot make an account).
    J('fan-volg-release','bezoeker','rare','phone','From a release link in WhatsApp, follow the band (no account)',{
      moment:'glance',hands:'one',eyes:'glance',noise:'ambient',momentBudget:2,act:true,home:'Public release → the follow form (first, M49) → address → Volgen',
      prep:c.mailFollowOn,cleanup:c.mailFollowOff,
      start:`/p/${c.slug}/r/${c.secretID}`,steps:[],goal:'#volgForm button[type=submit]',
      trigger:{ kind:'a release link shared in WhatsApp', path:`/p/${c.slug}/r/${c.secretID}`, steps:[] } }),
    J('vis-geheime-link','bezoeker','rare','desk','Listen to a private preview without an account',{moment:'desk',hands:'both',eyes:'screen',noise:'quiet',momentBudget:6,act:true,home:'Geheime link → afspelen',
      start:c.secretPath,steps:[],goal:'audio[controls][preload=none]' }),
    J('vis-gig', 'bezoeker', 'rare', 'phone', "When does the band play next? (from the poster's QR)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: '/p/{slug}',
      start: `/p/${c.slug}`, steps: [], goal: '#gigs li.show' }),
    J('vis-ics', 'bezoeker', 'rare', 'phone', "Put the band's gigs in my calendar", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: '/p/{slug} → agenda (.ics)', act: true,
      start: `/p/${c.slug}`, steps: [], goal: 'a[href$="/agenda.ics"]' }),
    // S83 (A1 1B): the fan from the group chat puts one gig in their calendar from its own row.
    J('fan-optreden-agenda', 'bezoeker', 'rare', 'phone', 'From the band link in WhatsApp: when do they play, put that gig in my calendar', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, who: 'R9',
      home: '/p/{slug} → the gig row → In je agenda zetten (that gig alone)', act: true,
      start: `/p/${c.slug}`, steps: [], goal: '#gigs li.show .gigacts a[href*="/agenda.ics?id="]',
      trigger: { kind: 'a link shared in WhatsApp', path: `/p/${c.slug}`, steps: [] } }),
    J('vis-fan', 'bezoeker', 'rare', 'phone', 'Ask to become aanhang', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: '/p/{slug} → Aanhang worden', act: true,
      start: `/p/${c.slug}`, steps: [], goal: '#fanJoin' }),
    J('vis-uitagenda', 'bezoeker', 'rare', 'desk', "What's on at this server's bands?", { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: '/uitagenda',
      start: `/p/${c.slug}`, steps: [T('Uitagenda', { sel: 'a' })], goal: 'article.ev' }),
    J('kwijt-hoelang', 'bezoeker', 'rare', 'phone', 'I used a return code on this phone. How long do I still have to wait?', {
      moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: '/ → Inloggen → remaining time',
      prep: c.waitingPhone, steps: [tap('#lndInvite')], goal: '#reclaimDue .waitBars' }),
    J('vis-login', 'bezoeker', 'weekly', 'phone', 'Sign in with a code', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: '/ → Inloggen', act: true,
      steps: [tap('#lndInvite')], goal: 'dialog[open] input' }),
    // The landing (J63): a visitor finds how to get in with one tap on "Hoe kom ik erbij?" in the hero.
    J('vis-lost-phone', 'bezoeker', 'rare', 'phone', 'Find recovery options on a borrowed phone without a password', { moment:'desk', hands:'one', eyes:'screen', noise:'quiet', momentBudget:3, home:'/ → Inloggen → Telefoon kwijt?',
      steps:[tap('#lndInvite'),tap('#loginHelp summary')], goal:'#loginForgot' }),
    J('vis-getin', 'bezoeker', 'once', 'phone', 'How do I get in? (the landing)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: '/ → Hoe kom ik erbij? → Erbij komen',
      steps: [tap('#lndHow')], goal: '#lnd-door-1' }),
    J('anon-request', 'bezoeker', 'once', 'phone', 'Ask to join as a musician without an invite', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3,
      home: 'Erbij komen → Erbij vragen', steps: [tap('#lndHow'), tap('#lndErbij')], goal: '#aqInst select',
      trigger: { kind: 'public agenda', path: '/uitagenda', steps: [tap('a[href="/aanvragen?muzikant=1"]')] } }),
    J('vis-bandrequest', 'bezoeker', 'rare', 'desk', 'Request a band on this server', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: '/ → Hoe kom ik erbij? → Nieuwe band beginnen', act: true,
      steps: [tap('#lndHow'), tap('#lndAanvraag')], goal: '#vAanvraag.active #aqForm #aqBand' }),
    J('vis-share', 'bezoeker', 'rare', 'phone', 'Open a shared song link', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: '/s/{token} (scat)',
      start: c.demo.share, steps: [], goal: '#scatView .pages > *' }),
    J('vis-post', 'bezoeker', 'rare', 'phone', "Read the band's news without an account (U47)", { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 6, home: '/p/{slug} → Berichten → the post',
      start: `/p/${c.slug}`, steps: [T('Lees het bericht', { sel: 'a' })], goal: '#body' }),
    J('vis-report', 'bezoeker', 'rare', 'desk', 'Report a public page without an account', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: '/p/{slug} → Melden', act: true,
      start: `/p/${c.slug}`, steps: [], goal: '#melden' }),

    // ---------------- pupil or parent (Lesbrief) ----------------
    J('les-songs', 'leerling', 'weekly', 'phone', 'Which songs and chords for the lesson?', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: '/lesbrief/{token}',
      start: c.lesbrief || '/lesbrief/none', steps: [], goal: see('Zomerregen', { sel: 'h2,h3,h4,b,strong,dt,li,p' }) }),
    J('les-chords', 'leerling', 'weekly', 'phone', 'Which chords, section by section? (U62)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, home: '/lesbrief/{token}',
      start: c.lesbrief || '/lesbrief/none', steps: [], goal: '.sec .bar' }),
    J('les-when', 'leerling', 'weekly', 'phone', 'When and where is the lesson?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'quiet', momentBudget: 3, home: '/lesbrief/{token}',
      start: c.lesbrief || '/lesbrief/none', steps: [], goal: see('Dinsdag 15:00', { sel: 'dd,p,li,td,span,div' }) }),

    // ---------------- the outer ring, from the outsider's first tap (O09) ----------------
    // Each starts at the link as it arrives in WhatsApp or a mail and ends at the outcome; buiten.mjs
    // checks the artefact itself (the preview card, the page signed out, the calendar entry). A route
    // that is not built yet is measured as a gap naming the item that closes it, never left out.
    J('crew-link', 'bezoeker', 'rare', 'phone', 'A friend asked to help at the door opens the task link from WhatsApp and takes it by name, no account (E15)', {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 3, who: 'R11', act: true,
      home: 'the gig link /optreden/{token} → name → Ik doe dit',
      start: c.crewLink || '/optreden/none', steps: [type('#claim #name', 'Ruben')], goal: '#claim button' }),
    J('org-geen-bemiddelaar', 'bezoeker', 'rare', 'desk', 'Ask for a band for an evening on a server without a mediator: the door reaches a band (E59)', {
      moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: 'R13', noMediator: true,
      home: '/avond → Vraag het de band (no Bemiddelaar on this server: a band to ask, or the direct agreement card)',
      start: '/uitagenda', steps: [tap('#avond')], trigger: { kind: 'the /avond link from a chat', path: '/avond', steps: [] },
      goal: '[data-ask-band], #vraag textarea' }),
    J('fam-kijken', 'bezoeker', 'rare', 'phone', "Family without an account watches the musician's non-public stream from the link in WhatsApp (I12)", {
      liveNow: true, moment: 'glance', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 1, who: 'R9',
      home: 'the kijklink → the stream plays (one tap at most)',
      gap: 'I12: no kijklink; a stream for followers opens the sign-in for someone without an account',
      start: `/live/${c.liveId || 0}`, steps: [], goal: { sel: 'video, #watch' } }),
    J('docent-binnen', 'leerling', 'weekly', 'phone', "The teacher's link from WhatsApp: what to practise for the next lesson, with the take to play along (H21)", {
      moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 1, who: 'R16',
      home: '/lesbrief/{token} → Oefenen voor de volgende les (the teacher\'s practice list and play-along takes)',
      start: c.lesbrief || '/lesbrief/none', steps: [], goal: see('^Oefenen voor', { sel: 'h2,h3,h4,summary,b,strong,dt' }) }),

    // ---------------- while playing: hands-free (K20) ----------------
    // On stage the hands are on the instrument and the voice is busy. Podium is opened before the
    // first song (pre: not counted for the moment); everything after must need no hand at all.
    // P54b: Bladeren is chosen once before the first song (pre) and carries on in every next song;
    // between songs the pedal moves on (a pedal press is the foot, not a hand).
    // A long chart may take many foot presses before the next song.
    // Count every press in the total without relaxing the zero-hand limit.
    // Both the player and leader also start from the set on the stand.
    J('lid-stage-turn', 'lid', 'weekly', 'phone', 'Correct the section clock by pedal through the final line and into the next song', { stageCheck:'turn', gigDay: true, moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0, home: 'Setlijst → Podium (Bladeren once for the whole set; the pedal moves on between songs)',
      // J40: Bladeren stays in the phone's folded Podium bar, and this device remembers it: the next Podium starts with it on (0 taps then).
      prep: c.stageFresh,
      steps: [...nextSet.map(s => ({ ...s, pre: true })), ...nextSong],
      alts: [[{ ...straksSet, pre: true }, ...nextSong]],
      trigger: { ...openSet, steps: nextSong }, goal: '#stagePlay[aria-pressed=true]' }),
    // K76: Bladeren follows the song's own structure (section times, bars x tempo, else Duur) and keeps the
    // section that plays marked and in view; after choosing it once, nothing is pressed (0 steps counted).
    // Bladeren stays in the phone's folded Podium bar (J40a), so 390 needs no ⋯ first.
    J('lid-stage-sections', 'lid', 'weekly', 'phone', 'Start Bladeren on a stand and see the section clock advance without a press', { stageCheck:'clock', moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0, home: 'Setlijst → Podium → Bladeren once; the pedal only corrects',
      prep: c.stageFresh, steps: [...nextSet.map(s => ({ ...s, pre: true })), tap('[data-a=playall]', { pre: true, wait: 8000 }), tap('#stagePlay', { pre: true })],
      alts: [[{ ...straksSet, pre: true }, tap('[data-a=playall]', { pre: true, wait: 8000 }), tap('#stagePlay', { pre: true })]],
      goal: '#stage .ak-b.ak-now' }),
    // E34: Bladeren and the set's audio start together. After the first play nothing is pressed: the band's
    // recording of song 1 ends, the next song comes up, and after the wait its take starts with the count-in.
    // One path only: each pass waits for the take's end and the 8 s between songs (reach's 100 s watchdog).
    J('lid-set-door', 'lid', 'weekly', 'phone', 'Run the set with its recordings and Bladeren, no tap between songs', { stageCheck:'setdoor', moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0,
      home: 'Setlijst → Podium → Bladeren and play once; each next song and its music start together',
      prep: c.stageFresh, steps: [...nextSet.map(s => ({ ...s, pre: true })), tap('[data-a=playall]', { pre: true, wait: 8000 }), tap('#stagePlay', { pre: true }), tap('#stageSrc:not([hidden]) [data-ss=play][data-on=false]', { pre: true })],
      goal: '#stageSrc:not([hidden]) [data-ss=play][data-on=true]' }),
    // E35 (22 Dec): someone picks the next song and wants everyone on it, then each reads on their own (no session).
    // From the song: Samen → Deel dit nummer (a phone's song header has no Samen without a session: ⋯ → Deel dit nummer);
    // on Podium: Meer → Dit liedje → Deel dit nummer (S51: Meer at every width).
    // followset.mjs (songchoice.mjs) checks that it opens on the other device and that nobody follows afterwards.
    J('leider-deel-nummer', 'leider', 'weekly', 'desk', 'Get the band on the song I picked, then let everyone read on their own (Deel dit nummer)', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 2,
      home: 'the song → Samen → Deel dit nummer (phone: ⋯ → Deel dit nummer); Podium → Dit liedje → Deel dit nummer', act: true,
      steps: [...songs.map(s => ({ ...s, pre: true })), T('Zomerregen', { sel: '[data-k]', pre: true }), tap('#samen', { vp: 1440, opener: true }), objMore],
      trigger: { kind: 'the song page (already open)', path: `/liedjes/${c.ids.zomerregen}`, steps: [tap('#samen', { vp: 1440, opener: true }), objMore] },
      goal: { t: 'Deel dit nummer', in: '.pop', sel: '[role=menuitem]' } }),
    // P54b: leading on Podium in Samen, the pedal turns the band's chunk; followers need nothing (followset.mjs).
    J('leider-lead-section', 'leider', 'weekly', 'desk', 'Turn the shared chart in Samen and distinguish a new chunk from a song change', { stageCheck:'lead', moment: 'hands-free', hands: 'none', eyes: 'band', noise: 'stage', momentBudget: 0, home: 'Podium → Samen → Samen starten, then the pedal',
      // J40: on Podium with nobody leading, Samen reads Samen leiden and the first tap leads (no menu).
      steps: [...nextSet.map(s => ({ ...s, pre: true })), ...leadSection],
      alts: [[{ ...straksSet, pre: true }, ...leadSection]],
      trigger: { ...openSet, steps: leadSection },
      // The run at one width leaves Sanne leading; the next run (another width, a retry) must find nobody leading.
      cleanup: stopLeading,
      goal: '#stage .ak-chunk.cur' }),
    J('leider-who-sees', 'leider', 'weekly', 'desk', 'See the lines every follower can read and which lines fall outside', { moment: 'hands-free', hands: 'none', eyes: 'chart', noise: 'stage', momentBudget: 0, home: 'Podium → Samen leiden: one common outline on the sheet',
      noPath: 'three simultaneous screens, exercised in followset.mjs: a tablet leader and two phones, one reads ahead and returns with Naar nu, 0 taps by the leader' }),
    J('lid-live-note', 'lid', 'weekly', 'phone', 'Note something during the rehearsal without stopping playing ("bridge te snel")', { moment: 'hands-free', hands: 'none', eyes: 'band', noise: 'rehearsal', momentBudget: 0, home: 'the session or the sheet, while playing',
      noPath: 'Playing leaves no hand free to type. A private margin note needs text entry and a recording marker cannot capture the note itself.' }),

    // ---------------- waiting member (Bo, 2.5) ----------------
    // J36: Bo reopens Akkoord while his request waits: "Je aanvraag bij De Demoband wacht", with Verzoek intrekken.
    // Since E16 only a link for several people (or four eyes) makes someone wait; a personal link admits at once.
    J('wacht-status', 'wacht', 'once', 'phone', 'I asked to join: is my request still waiting, and can I withdraw it?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'M2', home: 'reopening Akkoord: the request banner (band, check number, Verzoek intrekken)',
      steps: [], goal: { t: 'De Demoband', in: '#inbox', sel: '#inbPending' } }),
    J('wacht-remind', 'wacht', 'weekly', 'phone', 'Still waiting after days: is anyone looking at it?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'M2', home: 'the waiting screen; the lids get a reminder, then a neutral expiry',
      noPath: 'The waiting fixture uses a fresh, expiring request. It cannot show the experience of waiting several days for a response.' }),

    // ---------------- additional personas (K22) ----------------
    J('oud-first', 'zonderband', 'once', 'desk', 'Just left the band: what do I keep, and where is it?', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, who: 'R7',
      home: 'Vandaag → Afscheid → Mijn opnames', steps: [tap('#tAfscheid .tmain')], goal: '#byeOwn' }),
    J('oud-often', 'zonderband', 'monthly', 'phone', 'An ex-member hears the old band\'s new release', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, who: 'R7',
      noPath: 'The former member has no follow relationship with the old band. Opening the farewell folder does not test receiving a later release.' }),
    J('geluid-first', 'bezoeker', 'once', 'phone', 'The sound engineer opens the stage plot link from the band', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 3, who: 'R12', home: 'Gig briefing → Podiumplan',
      start:c.engineerBrief, steps:[], goal:'.stage .k-drums' }),
    J('geluid-often', 'bezoeker', 'rare', 'phone', 'At the venue: the input list and the stage plot for tonight\'s gig', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 6, who: 'R12', home: 'Gig briefing → Podiumplan → Inputlijst',
      start:c.engineerBrief, steps:[], goal:see('Beta 52',{sel:'body:has(.stage .k-drums) .channels td'}) }),
    J('ruimte-first', 'leider', 'once', 'desk', 'Join the rehearsal room we share with another band (code)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, who: 'R15', home: 'Band → Geld → Oefenruimtes',
      steps:[nav('band'),T('^Geld',{sel:'[data-tab=pot]'}),tap('#potRooms details:has(#roomJoin) summary'),type('#roomJoin [name=code]',c.roomCode)],
      goal:'#roomJoin button:enabled', act:true }),
    J('ruimte-often', 'lid', 'weekly', 'phone', 'Is the room free on rehearsal day, and what is our share of the rent?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'R15', home: 'Rehearsal → Oefenruimte → Band → Pot',
      start:`/afspraak/${c.veraEv}`,
      afterOpen:async p=>{
        if (!await p.until(`return !!document.querySelector('#afRooms .potroom:not(:has(.potbook)) .roomBook [name=day][value="${c.veraDay}"]')`))
          throw Error('the rehearsal has no free slot');
      },
      steps:[nav('band'),T('^Geld',{sel:'[data-tab=pot]'})],goal:see('jullie.*250',{sel:'#potRooms .roomShares label'}) }),
    J('buur-first', 'lid', 'once', 'desk', 'Another band on the server asks for contact: accept and get a shared space', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, who: 'R15', home: 'Scene → Bands → Verzoeken; Overleg → Ruimtes',
      noPath: 'The shared space uses an invitation code. Accepting a directory contact request needs a separate pair of bands still awaiting consent.' }),
    J('buur-often', 'lid', 'monthly', 'phone', 'Talk to the neighbour band in our shared space', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, who: 'R15', home: 'Message link from the other band',
      start:`/overleg/${c.spaceChat}`,steps:[],goal:see('mengtafel',{sel:`#m${c.sharedPost}`}) }),
    J('laag-first', 'lid', 'once', 'desk', 'A low-tech member gets in with a printed code and finds the set', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, who: 'R4',
      noPath: 'Requires a newly signed-out reader, a printed invitation and the matching first set. The fixture member already belongs to the band.' }),
    J('laag-often', 'lid', 'weekly', 'desk', 'Bring the set on paper, and read it offline at the gig', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 1, who: 'R4', home: 'Setlijst → Afdrukken; Ik → Instellingen → Dit apparaat (offline)',
      noPath: 'Taking a paper set to an offline venue spans two sessions. lid-print and lid-offline measure the separate actions.' }),
    J('taal-en-recordings', 'lid', 'weekly', 'phone', 'Find the control for adding a recording in English', {
      language: 'en-US,en', moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'rehearsal', momentBudget: 2, who: 'M1',
      home: 'Recordings → Add recording', steps: [nav('opnames')], goal: 'html[lang=en] #vRec.active #rNew[aria-label="Add recording"]' }),
    J('taal-de-unread', 'lid', 'weekly', 'phone', 'Find unread messages in a German inbox', {
      language: 'de-DE,de', moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 2, who: 'M1',
      home: 'Austausch → Inbox', steps: [nav('overleg')], goal: { t: '^Ungelesen', sel: 'html[lang=de] #talkIndex button[data-group=Ongelezen]' } }),
    J('taal-first', 'invaller', 'once', 'phone', 'A French-speaking invaller\'s first week: Vandaag, the planner answer, the set, the leerlijst in French', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'M1',
      noPath: 'The French welcome, first rehearsal answer and set require a new French-speaking stand-in. i18n.mjs exercises that account separately.' }),
    J('taal-often', 'invaller', 'weekly', 'phone', 'A non-Dutch speaker answers Kom je? and opens the set', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'M1',
      noPath: 'The reach stand-in uses Dutch. i18n.mjs checks translated answers and setlists with isolated language settings.' }),
    J('nabestaand-first', 'leider', 'once', 'desk', 'After a member died: In memoriam, keep their takes, tell the band', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, who: 'M4', home: 'Band → Leden → the member → In memoriam',
      steps:[nav('band'),T('^Leden',{sel:'[data-tab=leden]'}),ctx(`#bLeden li[data-mid="${c.julesID}"]`),menu('In memoriam')],
      goal:'#memDlg[open] #memGo',act:true }),
    J('nabestaand-often', 'admin', 'rare', 'desk', 'Next of kin asks the operator about an abandoned account', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: 'M4', home: 'Beheer → Mensen; a lid invite from the operator',
      noPath: 'A next-of-kin request starts outside the app and requires identity checks by the operator.' }),
    J('zaal-first', 'leider', 'rare', 'desk', 'Give the rehearsal room what we need: copy the list for the room staff', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: 'R12', home: 'the rehearsal → Wat we nodig hebben → Lijst voor de oefenruimte kopiëren',
      start:`/afspraak/${c.veraEv}`, steps:[],goal:'#vAfspraak .ndBox [data-nd=copy]' }),
    // E98 (C29): the press kit. A programmer gets the band's link in a mail (the kit itself) or finds it on the band page;
    // the booking line answers "who do I call". Sanne copies the kit's link from Band → Bandpagina.
    J('zaal-perskit', 'bezoeker', 'rare', 'phone', 'A programmer checks a band from its press kit: music, then who to contact', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'R12', home: '/p/{slug} → Perskit (or the kit link the band sent) → Contact',
      start: `/p/${c.slug}`, steps: [tap('#kitLink')], goal: '#kitContactText',
      trigger: { kind: 'the press-kit link in a mail from the band', path: `/p/${c.slug}/perskit`, steps: [] } }),
    J('leider-perskit', 'leider', 'monthly', 'desk', 'Send a venue our press kit: copy its link', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Band → Bandpagina → Perskit → Link kopiëren', act: true,
      steps: [nav('band'), tap('[data-tab=bandpagina]')], goal: '#bpKitUrl [data-bp=kitcopy]' }),
    J('machine-first', 'lid', 'rare', 'desk', 'The machine owner sees what their own machine does for the server', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: 'R22', home: 'Ik → Mijn machine', prep: c.ownerStatus,
      steps: [...ik], goal: {t:'Kan uit', sel:'[data-my-machine] strong'} }),
    J('minder-report', 'bezoeker', 'rare', 'desk', 'Someone reports that a member is younger than 16', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, who: 'M3', home: 'Melden → Jonger dan 16',
      noPath: 'A signed-out visitor cannot report an identified member. trust.mjs exercises the age report through a signed-in account.' }),

    // ---------------- lifecycle and shared spaces (K22) ----------------
    J('leider-handover', 'leider', 'rare', 'desk', 'Hand the band over to another lid before I step back (2.9 Vertrek)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Leden → my card; Ik → Instellingen → Per band → Vertrekken',
      steps:[nav('band'),T('^Leden',{sel:'[data-tab=leden]'}),ctx(`#bLeden li[data-mid="${c.sanneID}"]`)],
      goal:see('Ik vertrek',{in:'.pop',sel:'[role=menuitem]'}),act:true }),
    J('leider-end', 'leider', 'rare', 'desk', 'End the band for good: everyone downloads, then it closes (2.9)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Instellingen → Ingrijpend',
      steps:[nav('band'),T('Bandinstellingen',{sel:'[data-tab=instellingen]'}),bandGroup('ingrijpend'),tap('#closeWhat summary')],
      goal:'#closeBox:has(#closeWhat[open]) #closeExport[download]',act:true }),
    J('leider-wake', 'leider', 'rare', 'desk', 'Wake a resting band (2.9 Wekken)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'Band → Instellingen → Wekken',
      noPath: 'Waking a band needs a band already at rest. The shared demo band must remain active for permission and rehearsal journeys.' }),
    J('lid-space', 'lid', 'monthly', 'desk', 'Talk with a connected band in a space (3.5, for a lid)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, home: 'Overleg → Ruimtes',
      steps:[nav('overleg'),tap(`#talkIndex a[href="/overleg/${c.spaceChat}"]`)],
      goal:`#vTalk:has(#m${c.sharedPost}) .cvf textarea` }),
    J('lid-report-message', 'lid', 'rare', 'desk', 'Report one message to the admin (3.6 Melden on a message)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'the message → Melden',
      start:`/overleg/${c.spaceChat}`,steps:[ctx(`#m${c.sharedPost}`),menu('Melden'),tap('#reportDlg [name=cat][value=spam]')],
      goal:'#reportDlg:has([name=cat][value=spam]:checked) #reportSend',act:true }),
    J('leider-avond-confirm', 'leider', 'rare', 'desk', 'Confirm our line on the evening\'s agreement card (6.3 Afspreken)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 6, home: 'The gig → Voorwaarden van de avond → Mijn regel bevestigen',
      start: `/afspraak/${c.mediatedGig}`, steps: [tap('#afAgreement summary')], goal: '#afAgreement .afline.mine [data-confirm]' }),
    J('adm-setup', 'admin', 'once', 'desk', 'Install the server and become its admin (7.1 Opzetten)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'the setup link; akkoord admin claim',
      noPath: 'Initial server setup is complete before the first browser session. The runner claims the administrator through the CLI.' }),
    J('adm-stop', 'admin', 'once', 'desk', 'Stop the server per the terms: bands go read-only and download (7.6 Stoppen)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Beheer → Inrichten → Server overdragen of stoppen',
      steps:[tap('#admBtn'),...admTab('inrichten'),tap('.admsubs [data-view=overdragen]')],
      goal:'#admShutdownForm:has(#admShutdownRo):has(#admShutdownFinal) #admShutdownMsg' }),
    // The second admin takes the server over (E49, R21): what lives outside the database, on one card.
    J('tweede-beheerder', 'admin', 'rare', 'desk', 'Take the server over as the second admin: where it runs, who pays, where the keys, backups and machines are (7.6 Overdragen)', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 3, home: 'Beheer → Inrichten → Server overdragen of stoppen → Beheerderskaart',
      steps:[tap('#admBtn'),...admTab('inrichten'),tap('.admsubs [data-view=overdragen]')],
      goal:'#admCard[data-state]:has([data-card-fact=restore_test]):has([data-card-fact=sheet]) #admCardForm [name=host]' }),

    // ---------------- moments the domain audits found unmeasured (K22) ----------------
    // One link per outsider (E14): the friend found outside Akkoord opens the personal brief the band shared
    // in the group chat: their part, times, place, the fee and the set as scat, without an account.
    J('inv-one-gig', 'invaller', 'rare', 'phone', 'Asked for one gig: from "kun je op 14 maart?" to knowing what to play, when, where and for what fee', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 6, home: 'the personal brief link in the chat (/optreden/{token})',
      start: c.playerBrief || '/optreden/none', steps: [], goal: 'body:has(.fee) .song .sec .bar' }),
    // S87 (A1 proposal 1F, R5): the week before the gig the stand-in opens the same link again; the page
    // itself says on top what changed since the band sent it, with the day: no one has to tell them.
    J('dep-set-gewijzigd', 'invaller', 'weekly', 'phone', 'The week before the gig: did the set or the times change since the band sent my link?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, home: 'the personal brief link → Gewijzigd op {dag}: set, tijden on top',
      start: c.playerBrief || '/optreden/none', steps: [], goal: see('Gewijzigd op', { sel: 'p.changed b' }) }),
    J('leider-player-brief', 'leider', 'monthly', 'phone', 'Send the stand-in for one gig everything they need: Briefing on the open part, then Delen', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 2, home: 'the gig → Bezetting → Briefing → Delen',
      start: `/afspraak/${c.playerGig}`, steps: [tap('.plslot [data-a=brief][data-member="0"]')], goal: '#pbDlg[open] [data-b=share]' }),
    J('inv-confirm-gig', 'invaller', 'rare', 'phone', 'Tell the band I play that gig, from the link they sent (no account)', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 1, home: 'the personal brief link → Ik speel mee',
      prep: c.playerUnsure, start: c.playerBrief || '/optreden/none', steps: [tap('#meedoen button[value=ja]')], goal: '#meedoen .said.yes' }),
    J('lid-gig-gear', 'lid', 'weekly', 'phone', 'What gear goes to this gig, and who brings it?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 3, home: 'the gig → Wat we nodig hebben',
      noPath: 'what the band needs is planned per rehearsal only (Wie neemt wat mee); a gig has no gear list' }),
    // Stil geworden (P0-25, DESIGN §10.2f): Ruben went quiet; the one quiet notice in Sanne's bell opens his card with what she can do.
    J('leider-stil', 'leider', 'rare', 'phone', 'A bandmate went quiet: ask how it goes, lower the tier or give an end date', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: "the bell → Stil geworden → the member's card in Band → Leden", act: true,
      steps: [tap('#noticeBtn'), T('stil geworden', { in: '#insp' })], goal: '#inspB [data-quiet] [data-quiet-ask]',
      trigger: { kind: 'bell (Stil geworden)', path: '/liedjes', steps: [tap('#noticeBtn'), T('stil geworden', { in: '#insp' })] } }),
    // S85 (A1 1D): a mediator asks the band for an evening; the lid hears it in the bell and answers on the card.
    J('bem-band-gevraagd', 'leider', 'monthly', 'phone', 'A mediator asked the band for an evening: am I told, and can I answer?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, who: 'R1', home: 'the bell → Een bemiddelaar vraagt … → the card on Vandaag', act: true,
      steps: [tap('#noticeBtn'), T('bemiddelaar vraagt', { in: '#insp' })], goal: '#jdTodo .bkreq [data-answer=interesse]',
      trigger: { kind: 'bell (a mediator asked the band)', path: '/liedjes', steps: [tap('#noticeBtn'), T('bemiddelaar vraagt', { in: '#insp' })] } }),
    // S85: chosen for that evening, Vandaag asks a lid to confirm the band's line on the gig's card.
    J('bem-regel-bevestigen', 'leider', 'monthly', 'phone', 'We were chosen for a mediated evening: confirm our line', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, who: 'R1', home: 'Vandaag → Bevestig jullie regel → the gig\'s card', act: true,
      steps: [tap('a[data-kind=regel]'), tap('#afAgreement summary')], goal: '#afAgreement .afline.mine [data-confirm]' }),
    J('leider-remind-waiting', 'leider', 'monthly', 'phone', 'Someone waits for our yes: remind the other lids', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 4, home: 'Band → Leden → Wacht op jullie',
      noPath: 'Approval is available in Wacht op jullie. There is no separate action there for reminding the other members.' }),
    J('lid-ask-bandmate', 'lid', 'weekly', 'phone', 'Ask one bandmate privately ("neem jij de DI-box mee?")', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Band → Sanne → Bericht',
      steps:[nav('band'),T('Sanne',{in:'#bGallery',sel:'.mcard'}),T('^Bericht\\b',{in:'#inspB',sel:'button'})],
      goal:'#vTalk:has(.tkdirect) .cvf textarea' }),
    J('inv-dm-notice', 'invaller', 'weekly', 'phone', 'A band writes to me one-on-one: I am told', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Bell → direct message from Sanne',
      prep:c.dmNotice,steps:[tap('#noticeBtn')],goal:see('Sanne.*stuurde je (een bericht|[0-9]+ berichten)',{sel:'#inspB .ntl li'}) }),
    // P0-22: on a phone a song page hides the top bar; the bell lives in the object header's ⋯ (with its count).
    J('lid-notice-on-song', 'lid', 'weekly', 'phone', 'A song is open on stage and a bandmate writes to me: I see it and read it', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'stage', momentBudget: 2, home: 'the song page → ⋯ (count) → Meldingen',
      prep:c.stageNotice,start:`/liedjes/${c.ids.zomerregen}`,steps:[objMore,tap('.pop.sheet [data-a=objectNotices]',{vp:390}),tap('#noticeBtn',{vp:1440})],goal:see('Sanne.*stuurde je (een bericht|[0-9]+ berichten)',{sel:'#inspB .ntl li'}) }),
    // W36 (G25 B10, J6): Jules is named in a remark on a song: the notice opens the song at that remark,
    // its popover open on the mark, where he answers or leaves it. Today it opened the top of an Overleg thread.
    J('lid-melding-naar-opmerking', 'lid', 'weekly', 'phone', 'A bandmate names me in a remark on a song: the notice opens the song at that remark (J6)', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 2,
      home: 'bell / push / mail → the song at the remark, its popover open (Reageer, Klaar)',
      prep: c.remarkNotice, steps: [tap('#noticeBtn'), T('Sanne noemde je in', { in: '#insp' })], goal: see('hier samen inzetten', { sel: '#rmPop .rp-body' }),
      trigger: { kind: 'bell (Sanne noemde je in Zomerregen)', path: '/liedjes', steps: [tap('#noticeBtn'), T('Sanne noemde je in', { in: '#insp' })] } }),
    J('lid-prikbord-replies', 'lid', 'weekly', 'phone', 'Did anyone answer our band\'s Gezocht post?', { moment: 'glance', hands: 'one', eyes: 'glance', noise: 'ambient', momentBudget: 3, home: 'Vandaag → Te doen (Kennismaken / Laten liggen)',
      noPath: 'The demo post is an invitation for support acts from another band. It has no reply to a Gezocht post owned by this band.' }),

    // ---------------- W50: the consolidation's journeys, red first (A1 synthesis §4 Measurement, cause C9) ----------------
    // Each starts where the persona really starts (Vandaag, the Agenda tab they open, the gig page a notice opens),
    // counts the discovery taps under a maxTaps equal to the frequency's budget, and taps only what is visible.
    // A journey whose fix is not built yet carries `gap` with the item that closes it: GAP while it breaks,
    // FAIL once it passes, so that item's build drops the field (O09).
    // M7 (R2 Bram after a week away, R3 Jules): a month of dates, one tap per part with Ongedaan maken.
    // At a desk Maand flips a part in one click (S74); on a phone the part only opens the day, so a month
    // is three taps a date. Week's list (S79) flips at every width. The goal is the one-tap answer on a
    // date still to come: the month's part button (desk, it carries a label; a phone's is aria-hidden) or
    // Week's flip.
    J('lid-maand-invullen', 'lid', 'monthly', 'phone', 'Answer a month of dates after a week away: one tap per date part, not three', { moment: 'glance', hands: 'one', eyes: 'screen', noise: 'quiet', momentBudget: 4, maxTaps: 4, act: true,
      home: 'Agenda → Week or Maand → my answer on the part (one tap flips it, Ongedaan maken)',
      steps: month, alts: [[...upcoming, tap('#vAgenda [data-agseg=week]')]],
      goal: '#plGrid .pday:not(.past):not(.out) .pp[aria-label], #plGrid .plwd .plwp [data-a=flip]' }),
    // L2/L6 (R1 the setlist maker, per gig): the gig is confirmed, now its set. Linking it from the gig page
    // itself, not through the planner's day sheet (F7: 5 to 6 taps and a context switch before W22).
    J('leider-set-van-optreden', 'leider', 'monthly', 'phone', 'Attach the set to a confirmed gig from the gig\'s own page', { moment: 'one-hand', hands: 'one', eyes: 'screen', noise: 'ambient', momentBudget: 4, maxTaps: 4, act: true,
      home: 'the gig page → Setlijst → Setlijst kiezen of maken',
      steps: [...upcoming, tap(`#agList [data-gig="${c.announcedGig}"] a.agwhen`)],
      goal: { t: '^Setlijst (kiezen|maken)', in: '#vAfspraak [data-b=set]', sel: 'button,a' },
      trigger: { kind: 'the gig page (from its notice or Komend)', path: `/afspraak/${c.announcedGig}`, steps: [] } }),
    // L7 (R1, per gig): the run sheet's times, address and contact, on the gig page itself (W22: Tijden
    // invullen opens the planner form's draaiboek fields; before, only the planner form behind ⋯ → Bewerken).
    J('leider-draaiboek', 'leider', 'monthly', 'desk', 'Fill in the gig\'s run sheet (load-in, set start, address, contact) on the gig page', { moment: 'desk', hands: 'both', eyes: 'screen', noise: 'quiet', momentBudget: 4, maxTaps: 4, act: true,
      home: 'the gig page → Draaiboek → Tijden invullen (the same details form)',
      steps: [...upcoming, tap(`#agList [data-gig="${c.announcedGig}"] a.agwhen`)],
      goal: { t: '^Tijden invullen', in: '#vAfspraak [data-b=draaiboek]', sel: 'button,a' },
      trigger: { kind: 'the gig page (from its notice or Komend)', path: `/afspraak/${c.announcedGig}`, steps: [] } }),
  ];
};
// W50: the journeys the consolidation owes, with the item that brings each (A1 synthesis §4, product/A1/waves.md).
// reach prints OWED for each one missing from the catalogue on a full run, so a C-wave or in-flight A1 item that
// lands without its journey stays visible. Drop a line once its journey is in the catalogue on master.
// All six first owed (S77, S82, S83, S84, S85, S87) are in the catalogue since integ-87.
export const OWED_JOURNEYS = {};
