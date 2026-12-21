// The stage pack (docs/UX.md §4b3): a pedal test and mapping page (which key
// does your pedal send → next/previous page or song), Podiumlicht (red or
// amber on black), a performance lock (taps ignored until the lock is held for
// 1.5 s), a "volgende" card (the next song, its key and first chord) and the
// set clock ("nog 12 min tot pauze", over or under against the plan).
// songs.ts owns the stage and calls in here; nothing leaves the device.

import { overlay, $, esc, load, store, settings, setSetting, toast, on } from './core.ts';
import { onBeat } from './metronome.ts';
import { accentGroups } from '../music/beat.ts';
import { icon } from './icons.ts';
import { plan as mkPlan, clock, clockText, type Plan, type PlanIn } from './settimes.ts';

export type PedalAction = 'page+' | 'page-' | 'section+' | 'section-' | 'song+' | 'song-' | 'auto' | 'loop' | 'slower';
export const PEDAL_ACTIONS: [PedalAction, string][] = [
  ['page+', 'Volgende pagina'], ['page-', 'Vorige pagina'], ['section+', 'Volgende sectie'], ['section-', 'Vorige sectie'], ['song+', 'Volgend liedje'], ['song-', 'Vorig liedje'], ['auto', 'Automatisch bladeren aan/uit'],
  ['loop', 'Herhaal de sectie die speelt, aan/uit'], ['slower', 'Herhalen: een stap langzamer'],
];
/** Practice actions work wherever something plays (sheet, stage, a recording), not only on stage. */
const PRACTICE: Partial<Record<PedalAction, string>> = { loop: 'R', slower: 'Shift + R' };
/** The practice action this key is mapped to on this device, if any. */
export function pedalPractice(e: KeyboardEvent): 'loop' | 'slower' | undefined {
  const a = pedal[keyName(e)];
  return a === 'loop' || a === 'slower' ? a : undefined;
}
const LS_PEDAL = 'akkoord.pedal'; // this device's pedal: key → action (a pedal is paired with one device)
let pedal: Record<string, PedalAction> = load(LS_PEDAL, {});

/** A key as the pedal sends it: the physical code, else the key value. */
export const keyName = (e: KeyboardEvent) => e.code || e.key;
const keyLabel = (k: string) => ({ ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Space: 'Spatie', ' ': 'Spatie' } as Record<string, string>)[k] ?? k.replace(/^Key/, '').replace(/^Digit/, '');

interface Hooks { page: (d: number) => void; section: (d: number) => void; song: (d: number) => void; auto: () => void; open: () => boolean }
let hooks: Hooks | null = null;
let locked = false;

export function initStagePack(h: Hooks) {
  hooks = h;
  const lock = document.createElement('div');
  lock.id = 'stageLock'; lock.hidden = true;
  lock.innerHTML = `<button id="stageUnlock" type="button" aria-label="Ontgrendelen: houd 1,5 seconde vast"><span class="ul-ring"></span>${icon('lock')} <span>Vergrendeld · houd vast om te ontgrendelen</span></button>`;
  document.body.append(lock);
  const clk = document.createElement('div');
  clk.id = 'stageClock'; clk.hidden = true; clk.setAttribute('role', 'timer'); clk.setAttribute('aria-live', 'off');
  const next = document.createElement('div');
  next.id = 'stageNext'; next.hidden = true; next.setAttribute('aria-live', 'polite');
  const status = document.createElement('div');
  status.id = 'stageStatus';
  const pulse = document.createElement('div');
  pulse.id = 'stagePulse'; pulse.hidden = true; pulse.setAttribute('aria-hidden','true');
  onBeat(note => {
    pulse.hidden = !note || !h.open();
    if (note?.mark && !pulse.hidden) pulse.dataset.rhythm = note.mark;
    else delete pulse.dataset.rhythm;
    if (!note || pulse.hidden) return;
    pulse.dataset.beat = String(note.beat + 1);
    pulse.dataset.accent = String(note.accent);
    let offset = 0;
    pulse.innerHTML = `<b>${note.beat + 1}</b>` + accentGroups(note.meter).map(n =>
      '<span>' + Array.from({length:n}, () => offset++ === note.beat ? '<i class="now"></i>' : '<i></i>').join('') + '</span>'
    ).join('');
  });
  status.append(clk, pulse, next);
  document.body.append(status);
  initStageMenu();
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', applyLight);
  // While locked every tap is swallowed; only holding the lock unlocks.
  let hold = 0, hinted = 0;
  const cancel = () => { clearTimeout(hold); hold = 0; $('stageUnlock').classList.remove('holding') };
  const start = () => {
    if (hold || !locked) return;
    $('stageUnlock').classList.add('holding');
    hold = window.setTimeout(() => { cancel(); setLock(false); toast('Ontgrendeld.', 2000) }, 1500);
  };
  $('stageUnlock').addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start() }
  });
  for (const t of ['keyup','blur','pointerleave'] as const) $('stageUnlock').addEventListener(t, cancel);
  lock.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    if ((e.target as HTMLElement).closest('#stageUnlock')) start();
    else if (Date.now() - hinted > 3000) { hinted = Date.now(); toast('Vergrendeld: houd het slot onderaan 1,5 seconde vast.', 2500) }
  });
  for (const t of ['pointerup', 'pointercancel', 'pointerleave'] as const) lock.addEventListener(t, cancel);
  for (const t of ['click', 'dblclick', 'contextmenu', 'wheel', 'touchstart'] as const) lock.addEventListener(t, e => { e.preventDefault(); e.stopPropagation() }, { passive: false });
  on('settings', applyLight);
}

// ---------- keys ----------

/** The stage's keydown, before its own keys: the pedal's mapping and the lock. True when handled. */
export function stageKey(e: KeyboardEvent): boolean {
  if (locked && e.key === 'Escape') { e.preventDefault(); lockHint(); return true }
  const a = pedal[keyName(e)];
  if (!a || !hooks || PRACTICE[a]) return false;
  e.preventDefault();
  showStageBar(true);
  if (a === 'page+') hooks.page(1); else if (a === 'page-') hooks.page(-1);
  else if (a === 'section+') hooks.section(1); else if (a === 'section-') hooks.section(-1);
  else if (a === 'song+') hooks.song(1); else if (a === 'song-') hooks.song(-1);
  else hooks.auto();
  return true;
}

// ---------- lock ----------

export const lockHint = () => toast('Op slot: houd het slot vast om te ontgrendelen.', 2500);
export const stageLocked = () => locked;
export function setLock(on: boolean) {
  locked = on;
  closeStageMenu();
  for (const id of ['stageNav', 'stageStatus', 'stage']) $(id).inert = on;
  $('stageLock').hidden = !on;
  if (on) $('stageUnlock').focus({preventScroll:true});
  else { showStageBar(); $('stage').focus({preventScroll:true}) }
  document.body.classList.toggle('stage-locked', on);
  const b = document.getElementById('stageLockBtn');
  if (b) b.setAttribute('aria-pressed', String(on));
  if (on) toast('Vergrendeld: tikken doet niets meer, je pedaal werkt wel. Houd het slot vast om te ontgrendelen.', 3500);
}

// ---------- Podiumlicht ----------

const lights = ['normal', 'amber', 'red', 'dark'] as const;
function lightMode() {
  const dark = settings.theme === 'dark' || settings.theme === 'auto' && matchMedia('(prefers-color-scheme: dark)').matches;
  return settings.stageLight === 'auto' ? dark ? 'dark' : 'normal' : settings.stageLight;
}
export function applyLight() {
  const l = lightMode();
  $('stage').dataset.light = l;
  $('stageNav').dataset.light = l;
  document.body.dataset.stagelight = $('stage').hidden ? '' : l;
  const name = { normal: 'Normaal', dark: 'Donker', amber: 'Amber', red: 'Rood' }[l];
  const b = $('stageLight');
  b.innerHTML = icon('bulb') + name;
  b.setAttribute('aria-label', 'Podiumlicht · ' + name);
  for (const choice of $('stageLights').querySelectorAll<HTMLButtonElement>('[data-light]')) {
    choice.setAttribute('aria-pressed', String(choice.dataset.light === l));
  }
}

// On a narrow stage these exact controls live in a bottom menu. A popover
// keeps its own focus and dismissal without moving the live player nodes.
let dimTimer = 0;
export function showStageBar(pedal = false) {
  clearTimeout(dimTimer);
  const nav = $('stageNav');
  nav.classList.remove('dimmed');
  if (pedal || $('stagePlay').getAttribute('aria-pressed') === 'true') {
    dimTimer = window.setTimeout(() => {
      if (!nav.hidden && !$('stageTools').matches(':popover-open')) nav.classList.add('dimmed');
    }, 4000);
  }
}
export function toggleStageBar() {
  if ($('stageNav').classList.contains('dimmed')) showStageBar();
  else $('stageNav').classList.add('dimmed');
  $('stage').focus({preventScroll:true});
}
function closeStageMenu() {
  const tools = $('stageTools');
  if (tools.matches(':popover-open')) tools.hidePopover();
}
function initStageMenu() {
  const narrow = matchMedia('(max-width:1220px)');
  const tools = $('stageTools'), more = $('stageMore') as HTMLButtonElement;
  overlay({kind:'menu', root:tools, head:$('stageToolsHead'), opener:more, onDismiss:closeStageMenu});
  const sync = () => {
    closeStageMenu();
    tools.popover = narrow.matches ? 'auto' : null;
    more.popoverTargetElement = narrow.matches ? tools : null;
  };
  sync(); narrow.addEventListener('change', sync);
  tools.addEventListener('beforetoggle', e => {
    const open = (e as ToggleEvent).newState === 'open';
    more.setAttribute('aria-expanded', String(open));
    showStageBar();
    if (open) tools.scrollTop = 0;
  });
  tools.addEventListener('click', e => {
    if ((e.target as Element).closest('#stageExtras button,#stageParts,#stageLockBtn')) closeStageMenu();
  }, true);
  $('stageLight').onclick = () => setSetting('stageLight', lights[(lights.indexOf(lightMode()) + 1) % lights.length]);
  for (const l of lights) {
    $('stageLights').querySelector<HTMLButtonElement>(`[data-light="${l}"]`)!.onclick = () => setSetting('stageLight', l);
  }
  $('stageNav').addEventListener('pointerdown', () => showStageBar());
  $('stageNav').addEventListener('keydown', () => showStageBar());
}

// ---------- open / close ----------

export function stagePackOpen() { applyLight(); showStageBar() }
// A temporary view for this performance. Never write it into paper or sheet preferences.
let allParts: boolean | undefined;
export const stageAllParts = () => allParts ?? settings.otherParts === 'show';
export function stageParts(available: boolean, redraw: () => void) {
  const button = $('stageParts');
  button.hidden = !available;
  button.textContent = stageAllParts() ? 'Andere partijen verbergen' : 'Andere partijen tonen';
  button.setAttribute('aria-pressed', String(stageAllParts()));
  button.onclick = () => {
    if (locked) return;
    allParts = !stageAllParts();
    redraw();
  };
}
export function stagePackClose() {
  closeStageMenu();
  clearTimeout(dimTimer);
  allParts = undefined;
  if (locked) setLock(false);
  clockStop(); nextCard(null);
  document.body.dataset.stagelight = '';
}

// ---------- volgende ----------

export interface NextInfo { title: string; key: string; first: string; capo: number; tuning: string }
/** The card with the next song; null hides it. */
export function nextCard(n: NextInfo | null) {
  const el = document.getElementById('stageNext');
  if (!el) return;
  el.hidden = !n;
  if (!n) { el.innerHTML = ''; return }
  el.innerHTML = `<span class="sn-k">Volgende</span> <b class="sn-t">${esc(n.title || 'Naamloos')}</b>` +
    (n.key ? ` <span class="sn-key" data-tip="Toonsoort">${esc(n.key)}</span>` : '') +
    (n.first ? ` <span class="sn-first">begint op <b>${esc(n.first)}</b></span>` : '') +
    (n.capo ? ` <span>capo ${n.capo}</span>` : '') + (n.tuning ? ` <span class="sn-tun">${esc(n.tuning)}</span>` : '');
}

// ---------- set clock ----------

let plan: Plan | null = null, anchor = 0, entered = 0, at = 0, timer = 0;
/** Start the set clock for a set played from entry i: the plan starts now at i's planned time. */
export function clockStart(entries: PlanIn[], i: number, at0?: number) {
  plan = mkPlan(entries);
  if (!plan.items.length || plan.items.length !== entries.length) { clockStop(); return }
  const now = Date.now();
  at = i; entered = now; anchor = at0 ?? now - plan.items[i].at * 1000;
  clearInterval(timer); timer = window.setInterval(drawClock, 1000);
  drawClock();
}
/** Entry i is on stage now. */
export function clockEnter(i: number) {
  if (!plan || i === at) return;
  at = i; entered = Date.now(); drawClock();
}
export const clockAnchor=()=>plan?anchor:undefined;
export function clockStop() { clearInterval(timer); timer = 0; plan = null; const el = document.getElementById('stageClock'); if (el) el.hidden = true }
export function drawClock() {
  const el = document.getElementById('stageClock');
  if (!el) return;
  if (!plan || $('stage').hidden) { el.hidden = true; return }
  const now = Date.now(), c = clock(plan, at, entered, now, anchor);
  const t = new Date(now).toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  el.hidden = false;
  el.dataset.pace = Math.abs(c.delta) < 60 ? 'ok' : c.delta > 0 ? 'over' : 'under';
  el.innerHTML = `<b>${t}</b> · ${esc(clockText(c))}`;
}

// ---------- pedal page ----------

export function openPedal() {
  if (document.getElementById('pedalDlg')) return;
  const d = document.createElement('dialog');
  d.id = 'pedalDlg';
  d.setAttribute('aria-labelledby', 'pdT');
  let assigning: PedalAction | null = null, last = '';
  d.innerHTML = `<h2 id="pdT">${icon('key')} Pedaal</h2><div class="ovBody"></div>
    <div class="ovFoot row"><button data-p="reset">Alles terug naar standaard</button><span class="sp"></span><button class="pri" data-p="x">Klaar</button></div>`;
  const draw = () => {
    d.querySelector('.ovBody')!.innerHTML = `<p class="small">Een bluetooth-pedaal doet zich voor als toetsenbord. Druk op je pedaal om te zien welke toets het stuurt, en kies wat die toets doet: bladeren op het podium, of een sectie herhalen terwijl je meespeelt. Geldt alleen op dit apparaat.</p>
      <div class="pd-test" id="pdTest" aria-live="polite">${last ? `Ontvangen: <b id="pdLast">${esc(keyLabel(last))}</b> <span class="small">(${esc(last)})</span>${pedal[last] ? ` · doet nu: <b>${esc(PEDAL_ACTIONS.find(a => a[0] === pedal[last])![1])}</b>` : ''}` : 'Druk op je pedaal…'}</div>
      <table class="pd-map"><tbody>${PEDAL_ACTIONS.map(([a, l]) => {
        const keys = Object.entries(pedal).filter(([, v]) => v === a).map(([k]) => k);
        return `<tr data-act="${a}"><th>${l}</th><td>${keys.map(k => `<span class="pd-key">${esc(keyLabel(k))}<button class="sm" data-p="rm" data-k="${esc(k)}" aria-label="${esc(keyLabel(k))} loskoppelen">${icon('x')}</button></span>`).join(' ') || `<span class="small">${PRACTICE[a] ? 'toets ' + PRACTICE[a] : 'standaard'}</span>`}</td>
          <td><button class="sm${assigning === a ? ' pri' : ''}" data-p="set" data-a="${a}">${assigning === a ? 'Druk nu op het pedaal…' : 'Toewijzen'}</button></td></tr>`;
      }).join('')}</tbody></table>
      <p class="small">Altijd: pijltjes, PageUp/PageDown en spatie bladeren. Een toegewezen toets gaat voor.</p>
      <p class="small">Loopt het blad vanzelf (Bladeren), dan hoef je niets te drukken. Volgende of vorige pagina is dan een sectie verder of terug: het blad stelt zich bij op waar je bent.</p>`;
  };
  draw();
  d.addEventListener('keydown', e => {
    const k = keyName(e);
    if (e.key === 'Escape') return; // closes the dialog
    if (e.key === 'Tab' || ((e.key === 'Enter' || e.key === ' ') && !assigning && (e.target as HTMLElement).closest('button'))) return;
    e.preventDefault();
    last = k;
    if (assigning) {
      for (const [kk, v] of Object.entries(pedal)) if (kk === k || v === undefined) delete pedal[kk];
      pedal[k] = assigning; assigning = null; store(LS_PEDAL, pedal);
      toast(`${keyLabel(k)} is nu: ${PEDAL_ACTIONS.find(a => a[0] === pedal[k])![1]}.`, 2500, 'nod');
    }
    draw();
  });
  d.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-p]');
    if (!b) return;
    if (b.dataset.p === 'x') d.close();
    if (b.dataset.p === 'set') { assigning = b.dataset.a as PedalAction; draw(); d.querySelector<HTMLElement>(`[data-p=set][data-a="${assigning}"]`)?.focus() }
    if (b.dataset.p === 'rm') { delete pedal[b.dataset.k!]; store(LS_PEDAL, pedal); draw() }
    if (b.dataset.p === 'reset') { pedal = {}; store(LS_PEDAL, pedal); draw() }
  });
  d.addEventListener('close', () => d.remove());
  document.body.append(d);
  overlay({ kind: 'panel', root: d });
}
