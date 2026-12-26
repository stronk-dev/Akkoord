// Browser test: everything you can tap looks tappable (S45).
//
// A band member at a desk moves the mouse over a day, a row, a card or a small
// button and must see at once that it does something: the pointer changes, the
// thing answers on hover, and a keyboard user sees where focus is. A control that
// opens a menu carries a marker (⋯, a chevron or a caret), so nobody has to try
// it to find out (docs/UX.md, "Everything you can tap looks tappable").
//
// The walk, as a lid of the demo band at 1440×900 with a mouse (hover:hover):
// Vandaag, Liedjes, a song, Oefenen, Setlijsten and a set, Agenda, the planner,
// Opnames and a take, Overleg, Scene, Band, Ik and Ik → Instellingen, Beheer,
// Hulp; signed out the landing page, the public band page, the Uitagenda and
// the privacy page. W51 (A1 crosscut §6) adds the pages the walk skipped, where
// hidden primary verbs went unnoticed: the afspraak page of a gig and of a
// rehearsal, the night (Erna, and the library's night page), an Overleg thread,
// Prikbord, the editor, Podium, every Band subpage and every Ik subpage. A page
// that needs a tap to reach its state (the editor, Podium) names it as `enter`,
// done again after every reload of the probe and at 390.
// On each page every visible tappable thing is measured:
//   - candidates: button, a[href], summary, [role=button|tab|link|menuitem|
//     option|switch], [data-act], [tabindex≥0], a label around a checkbox or
//     radio, and any element with a click, pointer or mouse handler of its own
//     (addEventListener is watched from the first script, plus the onclick
//     properties). A handler on a large container that holds other controls is
//     a delegate (a list reading e.target.closest(...)) and not a target itself;
//   - cursor: the computed cursor is pointer (or grab or a resize cursor for a
//     handle), never auto, default or text;
//   - hover: with :hover forced over CDP (transitions off) something visible
//     changes on the element, its pseudo elements or its children;
//   - keyboard: the element can take focus (native, or tabindex ≥ 0) and with
//     :focus-visible forced it shows a ring or another visible change;
//   - marker: a control that opens a menu (aria-haspopup, or a click opens the
//     shared menu .pop.ctx: probed with every mutating request blocked and
//     destructive labels skipped) shows ⋯, a chevron (› ▾) or a caret; at 390 with touch,
//     every control that declares a menu (aria-haspopup) does too (a phone shows openers a
//     desk hides), except the top bar next to Samen, which has no room (PHONE_ALLOW).
//
// Verbs per persona moment (W51): on each page the visible verbs (buttons, button links, menu items,
// folds; not tabs, plain links or the shell's top bar and rail) are counted for the walk's lid at the desk
// (1440, mouse) and on the phone (390, touch): in view without scrolling, and on the whole page. They go
// to affordance.json and one `verbs` line per page, so a primary verb that moved behind a menu shows as a
// drop in the count in view. A page with no verb in view at either moment fails.
// Known findings (KNOWN below): an element the walk found without its affordance on a page W51 added,
// with the item that fixes it. It prints `known <item>` instead of FAIL while it lasts and an info line
// once it is gone, so the walk stays green on master and the gap stays visible.
//
// Allowlist (documented, kept small): ALLOW below, a selector and a reason each.
// AFFORD_REPORT=1 prints every finding as `info` instead of FAIL (the scan).
// AFFORD_OUT=<dir> (else E2E_SHOTS) writes affordance.json; with E2E_SHOTS (or
// AFFORD_SHOTS=1) every page is also captured at 390 and 1440, light and dark.
// usage: node test/e2e/affordance.mjs <baseURL> <newDemoband> <bin> <db>
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { page, check, finish, sleep, listeners, errors } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
import { DESTRUCTIVE } from './audit-checks.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
const REPORT = process.env.AFFORD_REPORT === '1';
const OUT = process.env.AFFORD_OUT || process.env.E2E_SHOTS;
const SHOTS = process.env.E2E_SHOTS || (process.env.AFFORD_SHOTS === '1' ? OUT : '');
const HERE = dirname(fileURLToPath(import.meta.url));

// Each entry: a selector, which checks it skips, and why.
const ALLOW = [
  ['#plGrid .pday, #plGrid .pday *', 'all', 'the planner month cell draws its own hover (inset ring, Openen) and pressed state on the whole cell (G24); plannerfilter checks it'],
  ['.rs-gl .gl-dot', 'focus', 'a take\'s dot on a song\'s growth line in Opnames is a mouse shortcut: the keyboard opens the same takes through the row itself (role=button, tabindex 0)'],
  ['#rCanvas, #rCl', 'hover,focus', 'the take\'s waveform and comment lane are scrub surfaces: the pointer answers and a tint would hide the wave; the keyboard seeks with the arrow keys on the take page and adds a comment at the playhead'],
  ['.verloop .vlb', 'hover', 'a block of the set\'s tempo curve: its width is the song\'s length; it answers with a tip, not a tint'],
];

// Known findings on the pages W51 added: page name (with ' at 390' for the phone's marker check), the end of
// the element's path as the walk prints it, the missing checks (comma separated) and the item that fixes it.
const KNOWN = [
  ['Avond (Erna)', 'div.sk-lanes-in>button.sk-b', 'hover', 'W43'],
  ['Avond (Erna)', '#kladblok', 'cursor,hover,keyboard', 'W43'],
  ['Overleg → gesprek at 390', 'button.cvtb[data-a=attmenu]', 'marker', 'W37'],
  ['Overleg → gesprek', 'div.cv>ol.cvl', 'cursor,hover', 'W37'],
  ['Band → statistiek', 'svg>g.stbar', 'cursor', 'W51 note, no owner yet'],
  ['Band → bandpagina', '#bpState', 'cursor,hover,keyboard', 'W51 note, no owner yet'],
  ['Band → bandpagina', '#bpPhotoRow', 'keyboard', 'W51 note, no owner yet'],
];
// Pages whose purpose is reading (the band's history): no verb is expected in view.
const READ = new Set(['Band → kroniek']);

// The marker icons: their paths, from icons.ts (dots, down, right, up, left).
const ICONS = readFileSync(join(HERE, '../../web/src/app/icons.ts'), 'utf8');
// The browser serialises <circle …/> as <circle …></circle>: compare the first element's attributes.
const MARKS = ['dots', 'down', 'right', 'up'].map(n => (new RegExp(`\\n  ${n}: *'<\\w+ ([^>]*?) ?/?>`).exec(ICONS) || [])[1]).filter(Boolean);
if (MARKS.length !== 4) throw Error('affordance: the marker icons were not found in icons.ts');

const WATCH = `(()=>{const W=new WeakSet();Object.defineProperty(window,'__akTap',{value:W});const o=EventTarget.prototype.addEventListener;
EventTarget.prototype.addEventListener=function(t,f,x){if(this instanceof Element&&/^(click|pointerup|pointerdown|mousedown|mouseup|dblclick)$/.test(t))W.add(this);return o.call(this,t,f,x)}})()`;

// Tag every visible candidate in document order with data-s45i and return what is known without CDP.
const COLLECT = `
  const ALLOW = ${JSON.stringify(ALLOW.map(a => [a[0], a[1]]))};
  const MARKS = ${JSON.stringify(MARKS)};
  const SEL = 'button,a[href],summary,[role=button],[role=tab],[role=link],[role=menuitem],[role=option],[role=switch],[data-act],[tabindex]:not([tabindex="-1"]),label:has(input[type=checkbox],input[type=radio])';
  const NOT = 'input,textarea,select,option,html,body,dialog,main,.view,[contenteditable=true],[contenteditable=""]';
  for (const e of document.querySelectorAll('[data-s45i]')) e.removeAttribute('data-s45i');
  document.getElementById('tip')?.setAttribute('hidden','');
  const shown = el => {
    if (!el.getClientRects().length || el.closest('[inert],[hidden],[aria-hidden=true]')) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility==='hidden' || cs.pointerEvents==='none' || +cs.opacity===0) return false;
    const r = el.getBoundingClientRect(); if (r.width < 2 || r.height < 2) return false;
    return true;
  };
  const handler = el => !!(el.onclick||el.onpointerdown||el.onpointerup||el.onmousedown||el.onmouseup||window.__akTap?.has(el));
  const area = innerWidth*innerHeight;
  const set = new Set();
  for (const el of document.querySelectorAll(SEL)) set.add(el);
  for (const el of document.querySelectorAll('body *')) if (handler(el)) set.add(el);
  const label = el => (el.getAttribute('aria-label') || el.innerText || el.title || el.id || el.localName).replace(/\\s+/g,' ').trim().slice(0,48);
  const path = el => { const p=[]; for(let e=el;e&&e!==document.body&&p.length<4;e=e.parentElement){ p.unshift(e.id?'#'+e.id:e.localName+(e.classList[0]?'.'+e.classList[0]:'')+(e.dataset.a?'[data-a='+e.dataset.a+']':'')); if(e.id)break } return p.join('>') };
  const rows = [];
  const list = [...set].filter(el => el.isConnected && !el.matches(NOT) && shown(el)).sort((a,b) => a===b?0:(a.compareDocumentPosition(b)&4?-1:1));
  for (const el of list) {
    if (el.disabled || el.getAttribute('aria-disabled')==='true') continue;
    const own = el.matches(SEL);
    const r = el.getBoundingClientRect();
    // A delegate: a handler on a container that holds controls of its own (a list reading
    // e.target.closest(...), a wrapper around one button) and is no control itself; or a large
    // surface such as the song sheet, whose own parts are the targets.
    if (!own && (el.querySelector(SEL) || r.width*r.height > area*0.25)) continue;
    const cs = getComputedStyle(el);
    const allow = ALLOW.find(a => el.matches(a[0]));
    if (allow?.[1] === 'all') { rows.push({ path: path(el), label: label(el), allowed: allow[0], allowSkip: 'all' }); continue }
    const svgs = [...el.querySelectorAll('svg')].map(s => s.innerHTML);
    const txt = (el.innerText||'').trim();
    const after = getComputedStyle(el,'::after'), before = getComputedStyle(el,'::before');
    // A pseudo element marks only when it draws something: text, a border (the .caret chevron) or a
    // fill. The phone's transparent hit areas (content "") are no marker.
    // (No backslashes: this runs from a template string.)
    const clear = c => c === 'transparent' || c.replace(/ /g,'').endsWith(',0)');
    const pseudo = s => s.content && s.content!=='none' && s.content!=='normal' && s.display!=='none' &&
      (s.content!=='""' || ['Top','Right','Bottom','Left'].some(k => parseFloat(s['border'+k+'Width'])>0 && !clear(s['border'+k+'Color'])) || !clear(s.backgroundColor));
    const marker = svgs.some(h => MARKS.some(m => h.includes(m))) || /[⋯…›▾▸⌄⌃❯]/.test(txt) || (el.matches('summary') && getComputedStyle(el).display==='list-item') || pseudo(after) || pseudo(before);
    const hp = el.getAttribute('aria-haspopup');
    const menu = (hp && hp!=='false' && hp!=='dialog') || el.matches('summary');
    const i = rows.length;
    el.dataset.s45i = String(i);
    // A label around a check box or radio: the box inside takes the focus and shows the ring.
    const box = el.matches('label') ? el.querySelector('input') : null;
    // The current tab, the chosen segment: tapping it again changes nothing, so it needs no hover.
    const current = el.matches('[aria-current]:not([aria-current=false]),[aria-selected=true],[aria-pressed=true],.on,.cur');
    rows.push({ i, path: path(el), label: label(el), tag: el.localName, own, cursor: cs.cursor, focusable: box ? box.tabIndex >= 0 && !box.disabled : el.tabIndex >= 0 || el.matches('summary,a[href],button'), viaBox: !!box, current, menu, marker, allowed: allow?.[0] ?? '', allowSkip: allow?.[1] ?? '', w: Math.round(r.width), h: Math.round(r.height) });
  }
  return rows; // the allowlisted ones without an index: counted, not measured
`;

// The visible verbs on the page (W51): what a person can do here, in view and in all.
const VERBS = `
  const V = 'button,[role=button],a.btn,input[type=submit],[role=menuitem],summary,[role=switch]';
  const shown = el => { if (!el.getClientRects().length || el.closest('[inert],[hidden],[aria-hidden=true]')) return false;
    const cs = getComputedStyle(el); if (cs.visibility==='hidden' || +cs.opacity===0) return false;
    const r = el.getBoundingClientRect(); return r.width >= 2 && r.height >= 2 };
  const all = [...document.querySelectorAll(V)].filter(e => !e.closest('header.top,nav.rail,#tip,.toast') && !e.disabled && shown(e));
  const inView = e => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth };
  const name = e => (e.getAttribute('aria-label') || e.innerText || e.title || '').replace(/\\s+/g,' ').trim().slice(0,32);
  const seen = all.filter(inView);
  return { inView: seen.length, total: all.length, labels: seen.map(name).filter(Boolean).slice(0, 40) };
`;
// The pages W51 added (filled in run()): only they must show a verb in view (a public page may be all links).
const W51 = new Set();
const MOMENT = { desk: 'lid at the desk, 1440', phone: 'lid on the phone, 390' };

// What is visible about an element, its pseudo elements and its first children.
const SNAP = `
  const el = document.querySelector('[data-s45i="'+I+'"]'); if (!el) return '';
  const P = ['background-color','background-image','color','box-shadow','text-decoration-line','text-decoration-color','text-decoration-thickness','opacity','filter','transform','outline-style','outline-color','outline-width','fill','stroke','scale','translate'];
  const one = (s) => { const o = P.map(p => s.getPropertyValue(p)); for (const side of ['top','right','bottom','left']) if (parseFloat(s.getPropertyValue('border-'+side+'-width'))>0) o.push(s.getPropertyValue('border-'+side+'-color')); return o.join('|') };
  const out = [one(getComputedStyle(el)), one(getComputedStyle(el,'::before')), one(getComputedStyle(el,'::after'))];
  const kids = el.querySelectorAll('*'); for (let k = 0; k < kids.length && k < 40; k++) { const s = getComputedStyle(kids[k]); out.push(one(s)+'|'+s.visibility+'|'+s.display) }
  return out.join('#');
`;

async function measure(p, name, retry = false) {
  const rows = await p.ev(COLLECT);
  const { root } = await p.send('DOM.getDocument', { depth: 0 });
  const { nodeIds } = await p.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: '[data-s45i]' });
  const tagged = rows.filter(r => r.i !== undefined);
  // The page redrew between the walk and the query (Ik → profiel fills in its sections after
  // it shows text): the node ids no longer line up with the rows, so walk the page again once.
  if (nodeIds.length !== tagged.length && !retry) { await sleep(800); return measure(p, name, true) }
  if (nodeIds.length !== tagged.length) {
    // Say which tagged candidates left the page between the walk and the query (a redraw), and how many the page still holds.
    const gone = await p.ev(`return ${JSON.stringify(tagged.map(r => [r.i, r.path]))}.filter(([i])=>!document.querySelector('[data-s45i="'+i+'"]')).map(([,p])=>p).slice(0,8).concat([document.querySelectorAll('[data-s45i]').length+' in the page'])`).catch(() => []);
    check(false, `${name}: tagged ${tagged.length} candidates, CDP found ${nodeIds.length}`, gone);
  }
  for (let k = 0; k < tagged.length && k < nodeIds.length; k++) {
    const r = tagged[k], nodeId = nodeIds[k];
    const snap = () => p.ev(`const I=${r.i};${SNAP}`);
    // A live redraw can replace the node between the query and the force: measure the rest, then retry once.
    try {
      const a = await snap();
      await p.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] });
      r.hover = (await snap()) !== a;
      await p.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
      r.ring = (await snap()) !== a;
      await p.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] });
    } catch { r.stale = true }
  }
  if (!retry && rows.some(r => r.stale)) { await sleep(800); return measure(p, name, true) }
  for (const r of rows) if (r.stale) { delete r.hover; delete r.ring } // redrawn twice while measured: no verdict on hover or focus
  return rows;
}

// Click each remaining button once, mutating requests blocked, and see whether the shared menu opens.
async function probe(p, name, path, rows, ready, enter) {
  const cands = rows.filter(r => r.i !== undefined && !r.menu && !r.allowed && r.tag !== 'a' && !new RegExp(DESTRUCTIVE, 'i').test(r.label + ' ' + r.path));
  for (const r of cands) {
    const res = await p.ev(`const el=document.querySelector('[data-s45i="${r.i}"]');if(!el||!el.isConnected)return 'gone';
      const before=location.pathname+location.search, had=new Set(document.querySelectorAll('dialog[open]'));
      el.click(); await new Promise(f=>setTimeout(f,260));
      const m=document.querySelector('.pop.ctx');
      const fresh=[...document.querySelectorAll('dialog[open]')].filter(x=>!had.has(x));
      const out=m?'menu':location.pathname+location.search!==before?'screen':fresh.length?'sheet':'';
      if(m){(document.activeElement||m).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));m.isConnected&&m.remove()}
      for(const x of fresh)try{x.close()}catch{}
      return out`).catch(() => 'error');
    r.opens = res;
    if (res === 'screen' || res === 'error' || res === 'sheet') {
      await open(p, path, ready, enter); await sleep(200);
      const again = await p.ev(COLLECT); // the same page, tagged again in the same order
      if (again.length !== rows.length) break;
    }
  }
}

// A known finding matches on the page, the end of the element's path and every missing check it names.
const knownFor = (name, path, miss) => KNOWN.find(k => k[0] === name && path.endsWith(k[1]) && k[2].split(',').every(m => miss.includes(m)));
function report(name, rows) {
  const skip = (r, c) => r.allowed && (r.allowSkip === 'all' || r.allowSkip.split(',').includes(c));
  let bad = [];
  for (const r of rows) {
    if (r.allowSkip === 'all') continue;
    const miss = [];
    if (!skip(r, 'cursor') && /^(auto|default|text)$/.test(r.cursor)) miss.push('cursor');
    if (!skip(r, 'hover') && r.hover === false && !r.current) miss.push('hover');
    if (!skip(r, 'focus') && !r.focusable) miss.push('keyboard');
    else if (!skip(r, 'focus') && r.ring === false && !r.viaBox) miss.push('focus');
    if (!skip(r, 'marker') && (r.menu || r.opens === 'menu') && !r.marker) miss.push('marker');
    if (miss.length) bad.push({ ...r, miss });
  }
  const known = [];
  for (const r of bad) {
    const line = `${name}: ${r.path} “${r.label}” ${r.w}×${r.h} lacks ${r.miss.join(', ')}${r.opens ? ` (opens a ${r.opens})` : ''}`;
    const k = knownFor(name, r.path, r.miss);
    if (k) { known.push(r); console.log(`known ${k[3]}: ${line}`) }
    else if (REPORT) console.log('info ' + line); else check(false, line);
  }
  for (const k of KNOWN.filter(k => k[0] === name && k[1] !== '(verbs)' && !bad.some(r => knownFor(name, r.path, r.miss) === k))) console.log(`info: known finding gone, drop it from KNOWN: ${k[0]} ${k[1]} (${k[3]})`);
  bad = bad.filter(r => !known.includes(r));
  check(rows.length > 2 && (REPORT || bad.length === 0), `${name}: everything tappable looks tappable (${rows.length} measured, ${rows.filter(r => r.allowed).length} allowed, ${bad.length} without an affordance)`);
  return bad;
}

async function shots(p, name, path, ready, enter) {
  if (!SHOTS) return;
  const dir = join(SHOTS, 'affordance'); mkdirSync(dir, { recursive: true });
  const file = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  for (const [w, h] of [[390, 844], [1440, 900]]) for (const theme of ['light', 'dark']) {
    await p.size(w, h);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
    await open(p, path, ready, enter); await sleep(400);
    await p.shot(join(dir, `${file}-${w}-${theme}.png`));
  }
  await p.size(1440, 900);
  await p.send('Emulation.setEmulatedMedia', { features: DESK });
  await open(p, path, ready, enter);
}
// A phone shows menu openers a desk hides (Overleg's +): at 390 with touch, every control that
// declares a menu (aria-haspopup) carries a marker. Next to Samen at ≤ 600 px the top bar has no room
// for one, as the band chip's chevron (app.html): those four are the exception.
const PHONE_ALLOW = 'body>.top :is(#bandBtn,#samen,#here,#whoBtn)';
async function phoneMarkers(p, name, path, ready, enter) {
  await p.size(390, 844);
  await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'hover', value: 'none' }, { name: 'pointer', value: 'coarse' }] });
  await open(p, path, ready, enter); await sleep(300);
  const verbs = await p.ev(VERBS);
  const rows = (await p.ev(COLLECT)).filter(r => r.i !== undefined && r.menu && r.tag !== 'summary');
  const top = await p.ev(`return document.getElementById('samen')?.offsetWidth ? [...document.querySelectorAll(${JSON.stringify(PHONE_ALLOW)})].map(e=>e.dataset.s45i) : []`);
  const bad = rows.filter(r => !r.marker && !(r.allowSkip || '').split(',').includes('marker') && !top.includes(String(r.i)));
  const known = bad.filter(r => knownFor(name + ' at 390', r.path, ['marker']));
  for (const r of bad) {
    const k = knownFor(name + ' at 390', r.path, ['marker']);
    if (k) console.log(`known ${k[3]}: ${name} at 390: ${r.path} “${r.label}” opens a menu without a marker`);
    else check(false, `${name} at 390: ${r.path} “${r.label}” opens a menu without a marker`);
  }
  check(REPORT || bad.length === known.length, `${name} at 390: every menu opener carries a marker (${rows.length} openers, ${bad.length} without, ${known.length} known)`);
  await p.size(1440, 900);
  await p.send('Emulation.setEmulatedMedia', { features: DESK });
  return { openers: rows.length, bad, verbs, rows: rows.map(r => ({ path: r.path, label: r.label, marker: r.marker })) };
}

// For the visual review: one control per page shown under a forced :hover, light and dark at 1440.
const HOVER = { Vandaag: '#jdAccount a.jdrow', Liedjes: '#sAdd', Liedje: '#sStage', Setlijst: '#lItems button.hd', Agenda: '#agList a.agset', Opnames: '#rNew', Take: '#rPlay', Band: '#bReady>a', 'Ik → Instellingen': '#ikJump a[data-jump=meldingen]', Hulp: '.hulpplace>summary', Beheer: '#admSetup summary', Landing: '#lndInvite', Bandpagina: '#login', Privacy: 'header nav a' };
async function hoverShots(p, name) {
  if (!SHOTS || !HOVER[name]) return;
  const dir = join(SHOTS, 'affordance'); mkdirSync(dir, { recursive: true });
  const file = name.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
  const { root } = await p.send('DOM.getDocument', { depth: 0 });
  const { nodeId } = await p.send('DOM.querySelector', { nodeId: root.nodeId, selector: HOVER[name] }).catch(() => ({}));
  if (!nodeId) return;
  await p.ev(`document.querySelector(${JSON.stringify(HOVER[name])})?.scrollIntoView({block:'center'})`);
  for (const theme of ['light', 'dark']) {
    await p.send('Emulation.setEmulatedMedia', { features: [...DESK, { name: 'prefers-color-scheme', value: theme }] });
    await p.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] }).catch(() => {});
    await sleep(150);
    await p.shot(join(dir, `${file}-1440-${theme}-hover.png`));
    await p.send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: [] }).catch(() => {});
  }
  await p.send('Emulation.setEmulatedMedia', { features: DESK });
}
const DESK = [{ name: 'prefers-reduced-motion', value: 'reduce' }, { name: 'hover', value: 'hover' }, { name: 'pointer', value: 'fine' }];

// Mutating requests are blocked while the probe clicks buttons (p.block).
const blockers = new Map();
listeners.add(m => {
  if (m.method !== 'Fetch.requestPaused') return;
  const p = blockers.get(m.sessionId); if (!p) return;
  const { requestId, request } = m.params;
  if (p.block && request.method !== 'GET' && request.method !== 'HEAD') p.send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' }).catch(() => {});
  else p.send('Fetch.continueRequest', { requestId }).catch(() => {});
});

// Open a page and wait until it is ready; `enter` ({ click, ready }) then puts it in the state the walk
// measures (the editor, Podium). This is set-up, not a journey: the click goes to the element directly.
async function open(p, path, ready, enter) {
  await p.go(path);
  if (!await p.until(ready, 9000)) return false;
  if (!enter) return true;
  // The probe on an earlier page clicks every button, #pEdit included, and the song page keeps its panes
  // (saveView): the editor can already be open here, and a click would close it again. Enter only when out.
  if (await p.ev(enter.ready).catch(() => false)) return true;
  await p.ev(`window.__affErr=[];addEventListener('error',e=>__affErr.push(String(e.message)));addEventListener('unhandledrejection',e=>__affErr.push(String(e.reason?.stack||e.reason)))`);
  await p.ev(`document.querySelector(${JSON.stringify(enter.click)})?.click()`);
  return p.until(enter.ready, 9000);
}

async function walk(p, pages, all) {
  blockers.set(p.sessionId, p); p.block = false;
  await p.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/*', requestStage: 'Request' }] });
  await p.send('DOM.enable'); await p.send('CSS.enable');
  await p.size(1440, 900);
  await p.send('Emulation.setEmulatedMedia', { features: DESK });
  for (const [name, path, ready, enter] of pages) {
    const ok = await open(p, path, ready, enter);
    check(ok, `${name}: the page opens at 1440`, await p.ev(`return [location.pathname+location.search, document.getElementById('vSongs')?.dataset.edit, document.getElementById('pEdit')?.getAttribute('aria-pressed'), ...(window.__affErr||[])].join(' | ')`));
    if (!ok) {
      all[name] = { path, open: false, rows: [], bad: [] };
      if (SHOTS) await p.shot(`${SHOTS}/affordance-notopen-${name.replace(/\W+/g, '-')}-1440.png`).catch(() => {});
      if (enter) { // why the state did not come: the page's flags, then whether a second click gets there
        const st = `const v=document.getElementById('vSongs');return JSON.stringify({ds:{...(v?.dataset||{})},body:document.body.className,samen:document.getElementById('samen')?.dataset.mode,focus:document.activeElement?.id||document.activeElement?.tagName,dlg:!!document.querySelector('dialog[open]')})`;
        const before = await p.ev(st).catch(e => e.message);
        await p.ev(`document.querySelector(${JSON.stringify(enter.click)})?.click()`);
        check(await p.until(enter.ready, 4000), `${name}: a second click enters it (diagnostic)`, { before, after: await p.ev(st).catch(e => e.message) });
      }
      continue;
    }
    try {
      await shots(p, name, path, ready, enter); // before the probe, which may leave the page in another state
      await p.ev(`if(!document.getElementById('s45still')){const s=document.createElement('style');s.id='s45still';s.textContent='*,*::before,*::after{transition:none!important;animation:none!important}';document.head.append(s)}`);
      await sleep(300);
      const rows = await measure(p, name);
      const desk = await p.ev(VERBS);
      await hoverShots(p, name);
      { const n = errors.length; p.block = true; try { await probe(p, name, path, rows, ready, enter) } finally { p.block = false; errors.length = n } } // a blocked request may log an error: not the page's
      all[name] = { path, rows, bad: report(name, rows) };
      all[name].phone = await phoneMarkers(p, name, path, ready, enter);
      const phone = all[name].phone.verbs;
      all[name].verbs = { desk, phone };
      console.log(`verbs ${name}: ${MOMENT.desk} ${desk.inView} in view of ${desk.total}; ${MOMENT.phone} ${phone.inView} in view of ${phone.total}`);
      if (W51.has(name) && !READ.has(name)) {
        const none = !(desk.inView > 0 && phone.inView > 0), k = knownFor(name, '(verbs)', ['verbs']);
        if (none && k) console.log(`known ${k[3]}: ${name}: no verb in view at the desk or on the phone`);
        else if (!none && k) console.log(`info: known finding gone, drop it from KNOWN: ${name} (verbs) (${k[3]})`);
        else check(!none, `${name}: a verb in view at the desk and on the phone`, JSON.stringify({ desk: desk.labels.slice(0, 8), phone: phone.labels.slice(0, 8) }));
      }
    } catch (e) {
      check(false, `${name}: the walk broke: ${e.message.slice(0, 200)}`);
      all[name] = { path, error: e.message, rows: [], bad: [] };
    }
  }
}

async function run() {
  const p = await page(base);
  await p.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  const { song, set, jam, later, night, channel } = await seedDemo(p, base, invite, bin, db);
  const take = (await p.ev(`return (await (await fetch('/api/recordings')).json())`)).find(r => r.take)?.id;
  const active = `return (document.querySelector('.view.active')?.innerText.trim().length ?? 0)>20`;
  const pages = [
    ['Vandaag', '/', `return document.getElementById('vToday').classList.contains('active')&&!!document.querySelector('#vToday .tkop')`],
    ['Liedjes', '/liedjes', `return document.getElementById('vSongs').classList.contains('active')&&!!document.querySelector('#vSongs .song, #vSongs [data-id]')`],
    ['Liedje', `/liedjes/${song}`, `return !!document.getElementById('sTitle')?.textContent.trim()&&!!document.querySelector('#pages *')`],
    ['Oefenen', '/oefenen', `return !!document.getElementById('prGrips')`],
    ['Setlijsten', '/setlijsten', active],
    ['Setlijst', `/setlijsten/${set}`, active],
    ['Agenda', '/agenda', `return !!document.querySelector('#agList')`],
    ['Planner', '/planner', `return !!document.querySelector('.view.active .pp, .view.active .pday')`],
    ['Opnames', '/opnames', `return !!document.querySelector('#rList .rl-sh, #rList li, #rList .rs-row, #rList .rl-empty')`],
    ...(take ? [['Take', `/opnames/${take}`, `return document.getElementById('vRec')?.classList.contains('active')&&!!document.querySelector('#vRec button')`]] : []),
    ['Overleg', '/overleg', `return !!document.querySelector('#tConv li[data-c], #vTalk .tkside .tch')`],
    ['Overleg → Inbox', '/overleg/inbox', `return !!document.querySelector('#vTalk .tkmain')&&(document.querySelector('#vTalk')?.innerText.length??0)>40`],
    ['Scene', '/scene', active],
    ['Band', '/band', `return !!document.querySelector('#vBand button, #vBand a')`],
    ['Ik', '/ik', `return !!document.querySelector('#vIk button, #vIk a')`],
    ['Ik → Instellingen', '/ik/instellingen', `return !!document.querySelector('.view.active .srbtn')`],
    ['Hulp', '/hulp', active],
    // W51: the pages the walk skipped (A1 crosscut §6). Each must show a verb in view at both moments.
    ['Afspraak (optreden)', `/afspraak/${jam}`, `return document.getElementById('vAfspraak')?.classList.contains('active')&&!!document.querySelector('#vAfspraak [data-b=draaiboek] [data-g=print]')`],
    ['Afspraak (repetitie)', `/afspraak/${later}`, `return document.getElementById('vAfspraak')?.classList.contains('active')&&!!document.querySelector('#vAfspraak [data-b=kom] button')`],
    ['Avond (Erna)', `/opnames/sessie/${night}`, `return document.getElementById('vAfspraak')?.classList.contains('active')&&!!document.querySelector('#vAfspraak [data-b=takes] button, #vAfspraak [data-b=takes] a')`],
    ['Avond (opnames)', `/opnames/sessie/${night}?deel=opnames`, `return document.getElementById('vRec')?.classList.contains('active')&&!!document.querySelector('#vRec button')`],
    ['Overleg → gesprek', `/overleg/${channel}`, `return !!document.querySelector('#vTalk .cvf textarea')`],
    ['Prikbord', '/scene/prikbord', `return !!document.querySelector('#pkList a.pkcard')`],
    ['Bewerken', `/liedjes/${song}`, `return !!document.getElementById('sTitle')?.textContent.trim()&&!!document.querySelector('#pages *')`,
      { click: '#pEdit', ready: `return document.getElementById('vSongs').dataset.edit==='1'&&document.getElementById('pEdit').getAttribute('aria-pressed')==='true'` }],
    ['Podium', `/liedjes/${song}`, `return !!document.getElementById('sTitle')?.textContent.trim()&&!!document.querySelector('#pages *')`,
      { click: '#sStage', ready: `return !document.getElementById('stage').hidden&&!!document.querySelector('#stage .ak-c')` }],
    ...['leden', 'instellingen', 'geld', 'spullen', 'statistiek', 'podiumplan', 'leerlijst', 'afspraken', 'kroniek', 'bandpagina', 'podium']
      .map(sub => [`Band → ${sub}`, `/band/${sub}`, `return document.getElementById('vBand')?.classList.contains('active')&&(document.querySelector('#vBand')?.innerText.trim().length??0)>40&&!document.querySelector('#vBand .loading')`]),
    ...['profiel', 'agenda', 'account', 'privacy', 'muzikantkaart', 'geld', 'opnames', 'invalwerk', 'aantekeningen', 'uitnodigen']
      .map(sub => [`Ik → ${sub}`, `/ik/${sub}`, `return document.getElementById('vIk')?.classList.contains('active')&&(document.querySelector('#vIk')?.innerText.trim().length??0)>40`]),
  ];
  for (const [name] of pages.slice(pages.findIndex(x => x[0] === 'Afspraak (optreden)'))) W51.add(name);
  const all = {};
  await walk(p, pages, all);
  // Beheer as the server's admin (the demo's first account takes the role here, after the walk above,
  // so Vandaag still shows the offer to become admin as a new server does).
  const cli = (...a) => execFileSync(bin, ['admin', ...a, '-data', db], { encoding: 'utf8' }).trim();
  const sanne = /^(\d+)\s/m.exec(cli('list', '-q', 'Sanne').split('\n').slice(1).find(l => l.includes('Sanne')) ?? '')?.[1];
  check(sanne, 'setup: Sanne\'s account id for the admin role', sanne);
  if (sanne) cli('grant', '-account', sanne);
  // Beheer asks for a fresh sign-in after FreshFor; the walk above can outlast it on a loaded runner.
  // Sanne signed in for this walk, so her sessions count as fresh again (set-up, not a journey).
  if (sanne) execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, `UPDATE sessions SET auth_at = unixepoch() WHERE account_id = ${+sanne}`]);
  await walk(p, [['Beheer', '/beheer', `return !!document.querySelector('#admWrap [data-tab]')`]], all);

  await p.ev(`await fetch('/api/band/page',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({public:{on:true,bio:true,takes:true,gigs:true}})})`).catch(() => {});
  const slug = await p.ev(`return (await (await fetch('/api/band/page')).json())?.page?.public?.slug||''`).catch(() => '');
  const out = await page(base);
  await out.send('Page.addScriptToEvaluateOnNewDocument', { source: WATCH });
  const text = `return document.body.innerText.trim().length>40`;
  await walk(out, [
    ['Landing', '/', `return !!document.querySelector('.lnd')&&document.body.innerText.trim().length>40`],
    ...(slug ? [['Bandpagina', `/p/${slug}`, text]] : []),
    ['Uitagenda', '/uitagenda', text],
    ['Privacy', '/privacy', `return !!document.getElementById('policy')`],
  ], all);
  const pageCount = Object.values(all).map(v => v.bad.length);
  check(true, `walked ${Object.keys(all).length} pages, ${pageCount.reduce((a, b) => a + b, 0)} elements without an affordance`);
  if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(join(OUT, 'affordance.json'), JSON.stringify(all, null, 1)) }
}
try { await run(); finish() } catch (e) { finish(e) }
