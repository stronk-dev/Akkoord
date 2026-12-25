import { COVERING } from './widths.ts';
import { t as msg, locale } from './i18n.ts';
// The stage pack (docs/UX.md §4b3): a pedal test and mapping page (which key
// does your pedal send → next/previous page or song), Podiumlicht (red or
// amber on black), a performance lock (taps ignored until the lock is held for
// 1.5 s), a "volgende" card (the next song, its key and first chord) and the
// set clock ("nog 12 min tot pauze", over or under against the plan).
// songs.ts owns the stage and calls in here; nothing leaves the device.

import { overlay, $, esc, load, store, settings, setSetting, stageToast as toast, stageNotices, on } from './core.ts';
import { onBeat } from './metronome.ts';
import { accentGroups } from '../music/beat.ts';
import { icon } from './icons.ts';
import { plan as mkPlan, clock, clockText, type Plan, type PlanIn } from './settimes.ts';
import type { NextOwn } from './nextown.ts';
import { midiSupported, midiState, midiPrefs, midiRoute, midiLearn, onMidi, midiInputs, midiOutputs, setMidiPrefs, midiStart, midiStop, midiResume } from './midi.ts';
import { parseMidiKey, noteName } from './midimap.ts';

export type PedalAction = 'page+' | 'page-' | 'section+' | 'section-' | 'song+' | 'song-' | 'auto' | 'loop' | 'slower';
const pedalActions = (): [PedalAction, string][] => [
  ['page+', msg('chart.nextPage')], ['page-', msg('chart.prevPage')], ['section+', msg('chart.nextSec')], ['section-', msg('chart.prevSec')], ['song+', msg('chart.nextSong')], ['song-', msg('chart.prevSong')], ['auto', msg('chart.toggleAuto')],
  ['loop', msg('chart.loop')], ['slower', msg('chart.slow')],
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
const keyLabel = (k: string) => midiLabel(k) ?? ({ ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Space: msg('chart.space'), ' ': msg('chart.space') } as Record<string, string>)[k] ?? k.replace(/^Key/, '').replace(/^Digit/, '');

/** A MIDI pedal key in words: "C2 · kanaal 10", "CC 64 · kanaal 1", "PC 5 · kanaal 4". */
function midiLabel(k: string) {
  const m = parseMidiKey(k);
  if (!m) return null;
  const v = { n: m.kind === 'n' ? noteName(m.num) : String(m.num), ch: String(m.ch) };
  return m.kind === 'n' ? msg('midi.n', v) : m.kind === 'cc' ? msg('midi.cc', v) : msg('midi.pc', v);
}

interface Hooks { page: (d: number) => void; section: (d: number) => void; song: (d: number) => void; auto: () => void; open: () => boolean }
let hooks: Hooks | null = null;
let locked = false;

let practice: ((a: 'loop' | 'slower') => boolean) | null = null;
/** The player runs the practice actions (nowplaying.ts), wherever something plays. */
export const onPedalPractice = (f: typeof practice) => { practice = f };

/**
 * A pedal key that is not a keyboard event (a MIDI note, controller or program
 * change, midi.ts): the same map and actions as a key pedal, so a leader's pad
 * turns for everyone following in Samen. Like keys, not while a dialog is open.
 */
export function pedalInput(k: string): boolean {
  const a = pedal[k];
  if (!a || document.querySelector('dialog[open]')) return false;
  if (a === 'loop' || a === 'slower') return practice?.(a) ?? false;
  if (!hooks?.open()) return false;
  act(a);
  return true;
}
function act(a: PedalAction) {
  if (!hooks) return;
  showStageBar(true);
  if (a === 'page+') hooks.page(1); else if (a === 'page-') hooks.page(-1);
  else if (a === 'section+') hooks.section(1); else if (a === 'section-') hooks.section(-1);
  else if (a === 'song+') hooks.song(1); else if (a === 'song-') hooks.song(-1);
  else hooks.auto();
}

export function initStagePack(h: Hooks) {
  hooks = h;
  midiRoute(k => { pedalInput(k) });
  midiResume();
  const lock = document.createElement('div');
  lock.id = 'stageLock'; lock.hidden = true;
  lock.innerHTML = `<button id="stageUnlock" data-i18n-label="chart.unlock" type="button" aria-label="${esc(msg('chart.unlock'))}"><span class="ul-ring"></span>${icon('lock')} <span data-i18n="chart.locked">${msg('chart.locked')}</span></button>`;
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
    hold = window.setTimeout(() => { cancel(); setLock(false); toast(msg('chart.unlocked'), 2000) }, 1500);
  };
  $('stageUnlock').addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); start() }
  });
  for (const t of ['keyup','blur','pointerleave'] as const) $('stageUnlock').addEventListener(t, cancel);
  lock.addEventListener('pointerdown', e => {
    e.preventDefault(); e.stopPropagation();
    if ((e.target as HTMLElement).closest('#stageUnlock')) start();
    else if (Date.now() - hinted > 3000) { hinted = Date.now(); toast(msg('chart.hold'), 2500) }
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
  act(a);
  return true;
}

// ---------- lock ----------

export const lockHint = () => toast(msg('chart.holdHint'), 2500);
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
  if (on) toast(msg('chart.lockedTip'), 3500);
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
  const name = { normal: msg('set.normal'), dark: msg('set.dark'), amber: msg('chart.amber'), red: msg('set.red') }[l];
  const b = $('stageLight');
  b.innerHTML = icon('bulb') + name;
  b.setAttribute('aria-label', msg('set.stageLight')+' · '+name);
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
      if (!nav.hidden && !stageMenuOpen()) nav.classList.add('dimmed');
    }, 4000);
  }
}
export function toggleStageBar() {
  if ($('stageNav').classList.contains('dimmed')) showStageBar();
  else $('stageNav').classList.add('dimmed');
  $('stage').focus({preventScroll:true});
}
/** Is a Meer menu of the stage open (the phone sheet, or the desk menu)? Esc then closes the menu, not Podium. */
export const stageMenuOpen = () => $('stageTools').matches(':popover-open') || !!document.getElementById('stageDesk')?.matches(':popover-open');
function closeStageMenu() {
  for (const m of [$('stageTools'), document.getElementById('stageDesk')]) if (m?.matches(':popover-open')) m.hidePopover();
}
/**
 * From 1280 px (widths.ts XL) the bar keeps what a player needs between two songs (next song,
 * where we are, letters, lock, close, and the tools the band uses in the room)
 * and puts the rare controls behind the same Meer as on a phone, in the same
 * groups (S51): Toon and Delen (Dit liedje), Pagina's (Blad), the four lights
 * (Licht), Tekenen and Pedaal (Gereedschap). Below 1280 they go back to their
 * place in the phone sheet. The nodes move, so their handlers and state stay.
 */
function deskMenu() {
  const box = document.createElement('div');
  box.id = 'stageDesk'; box.setAttribute('aria-label', msg('songs.stage')); box.dataset.i18nLabel = 'songs.stage';
  const head = document.createElement('div');
  head.id = 'stageDeskHead'; head.innerHTML = `<b data-i18n="songs.stage">${esc(msg('songs.stage'))}</b>`;
  const group = (id: string, title: string) => {
    const sec = document.createElement('section');
    sec.id = id; sec.innerHTML = `<h3 data-i18n="${title}">${esc(msg(title))}</h3>`;
    return sec;
  };
  const song = group('stageDeskSong', 'chart.this'), sheet = group('stageDeskSheet', 'songs.sheetLabel'), tools = group('stageDeskTools', 'chart.tools');
  box.append(head, song, sheet, tools);
  $('stageStrip').after(box);
  const lights = $('stageLights');
  const movers: [HTMLElement, HTMLElement][] = [
    [$('stageDn').parentElement!, song], [$('stageRead'), song], [$('stageShare'), song], [$('stageLay'), sheet],
    [lights, box], [$('stageInk'), tools], [$('stagePedal'), tools],
  ];
  const marks = movers.map(([el]) => { const m = document.createComment(el.id || 'stage-tone'); el.before(m); return m });
  const place = (desk: boolean) => {
    movers.forEach(([el, to], i) => {
      if (desk) { if (el === lights) to.insertBefore(el, tools); else to.append(el) }
      else marks[i].after(el);
    });
  };
  return { box, head, place };
}
function initStageMenu() {
  const narrow = matchMedia(COVERING);
  const tools = $('stageTools'), more = $('stageMore') as HTMLButtonElement;
  const desk = deskMenu();
  overlay({kind:'menu', root:tools, head:$('stageToolsHead'), opener:more, onDismiss:closeStageMenu});
  overlay({kind:'menu', root:desk.box, head:desk.head, opener:more, onDismiss:closeStageMenu});
  const sync = () => {
    closeStageMenu();
    desk.place(!narrow.matches);
    tools.popover = narrow.matches ? 'auto' : null;
    desk.box.popover = narrow.matches ? null : 'auto';
    more.popoverTargetElement = narrow.matches ? tools : desk.box;
    more.setAttribute('aria-controls', narrow.matches ? 'stageTools' : 'stageDesk');
  };
  sync(); narrow.addEventListener('change', sync);
  for (const menu of [tools, desk.box]) menu.addEventListener('beforetoggle', e => {
    const open = (e as ToggleEvent).newState === 'open';
    more.setAttribute('aria-expanded', String(open));
    showStageBar();
    if (open) menu.scrollTop = 0;
  });
  // A button in the sheet acts first (Samen opens its menu at the button), then the sheet closes.
  tools.addEventListener('click', e => {
    if ((e.target as Element).closest('#stageExtras button,#stageParts,#stageRead,#stageLockBtn')) setTimeout(closeStageMenu);
  }, true);
  desk.box.addEventListener('click', e => {
    if ((e.target as Element).closest('#stageDeskTools button,#stageShare,#stageRead')) setTimeout(closeStageMenu);
  }, true);
  $('stageLight').onclick = () => setSetting('stageLight', lights[(lights.indexOf(lightMode()) + 1) % lights.length]);
  for (const l of lights) {
    $('stageLights').querySelector<HTMLButtonElement>(`[data-light="${l}"]`)!.onclick = () => setSetting('stageLight', l);
  }
  $('stageNav').addEventListener('pointerdown', () => showStageBar());
  $('stageNav').addEventListener('keydown', () => showStageBar());
}

// ---------- open / close ----------

export function stagePackOpen() { stageNotices(true); applyLight(); showStageBar() }
// A temporary view for this performance. Never write it into paper or sheet preferences.
let allParts: boolean | undefined;
export const stageAllParts = () => allParts ?? settings.otherParts === 'show';
export function stageParts(available: boolean, redraw: () => void) {
  const button = $('stageParts');
  button.hidden = !available;
  button.textContent = stageAllParts() ? msg('chart.hide') : msg('chart.show');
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
  stageNotices(false);
}

// ---------- volgende ----------

export interface NextInfo { title: string; key: string; first: string; capo: number; tuning: string; own?: NextOwn }
/** The reader's own line beside the next song (M43): my part or that I sit out, my first sound, the bpm. On the
 *  card's one line: a taller status row re-lays the stage out and would drop Bladeren's place mid-song (integ-97). */
const OWN_CSS = '#stageNext .sn-own{font-weight:600}#stageNext .sn-own:before{content:\' · \';font-weight:400}#stageNext .sn-own span{margin-left:0}#stageNext .sn-out{color:#a3381f}body:is([data-stagelight=dark],[data-stagelight=amber],[data-stagelight=red]) #stageNext .sn-out{color:inherit}';
function ownLine(o: NextOwn) {
  const bits = [
    o.sitOut ? `<span class="sn-out">${esc(msg('stageNext.sitOut'))}</span>` : o.part ? `<span class="sn-part">${esc(msg('stageNext.you', { part: o.part }))}</span>` : '',
    o.sound ? `<span class="sn-snd">${esc(msg(o.patch ? 'stageNext.soundOwn' : 'stageNext.sound', { sound: o.sound, patch: o.patch }))}</span>` : '',
    o.bpm ? `<span class="sn-bpm">${o.bpm} bpm</span>` : '',
  ].filter(Boolean);
  return bits.length ? `<span class="sn-own">${bits.join(' · ')}</span>` : '';
}
/** The card with the next song; null hides it. */
export function nextCard(n: NextInfo | null) {
  const el = document.getElementById('stageNext');
  if (!el) return;
  el.hidden = !n;
  if (!n) { el.innerHTML = ''; return }
  if (!document.getElementById('stageNextCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'stageNextCss', textContent: OWN_CSS }));
  el.innerHTML = `<span class="sn-k">${msg('tour.next')}</span> <b class="sn-t">${esc(n.title || msg('songs.untitled'))}</b>` +
    (n.key ? ` <span class="sn-key" data-tip="${esc(msg('chart.key'))}">${esc(n.key)}</span>` : '') +
    (n.first ? ` <span class="sn-first">${msg('chart.starts')} <b>${esc(n.first)}</b></span>` : '') +
    (n.capo ? ` <span>capo ${n.capo}</span>` : '') + (n.tuning ? ` <span class="sn-tun">${esc(n.tuning)}</span>` : '') +
    (n.own ? ownLine(n.own) : '');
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
/** The set changed on stage (E90): the same clock (start and current entry) over the new running order. */
export function clockReplan(entries: PlanIn[]) {
  if (!plan) return;
  const p = mkPlan(entries);
  if (!p.items.length || p.items.length !== entries.length) { clockStop(); return }
  plan = p; drawClock();
}
export function clockStop() { clearInterval(timer); timer = 0; plan = null; const el = document.getElementById('stageClock'); if (el) el.hidden = true }
export function drawClock() {
  const el = document.getElementById('stageClock');
  if (!el) return;
  if (!plan || $('stage').hidden) { el.hidden = true; return }
  const now = Date.now(), c = clock(plan, at, entered, now, anchor);
  const t = new Date(now).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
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
  d.innerHTML = `<h2 id="pdT">${icon('key')} ${msg('chart.pedal')}</h2><div class="ovBody"></div>
    <div class="ovFoot row"><button data-p="reset">${msg('chart.reset')}</button><span class="sp"></span><button class="pri" data-p="x">${msg('setlist.done')}</button></div>`;
  const draw = () => {
    const focus = (document.activeElement as HTMLElement | null)?.dataset?.p;
    d.querySelector('.ovBody')!.innerHTML = `<p class="small">${msg('chart.pedalHint')}</p>
      <div class="pd-test" id="pdTest" aria-live="polite">${last ? `${msg('chart.received')}: <b id="pdLast">${esc(keyLabel(last))}</b>${parseMidiKey(last) ? '' : ` <span class="small">(${esc(last)})</span>`}${pedal[last] ? ` · ${msg('chart.action')}: <b>${esc(pedalActions().find(a => a[0] === pedal[last])![1])}</b>` : ''}` : msg(midiState() === 'on' ? 'midi.press' : 'chart.press')}</div>
      <table class="pd-map"><tbody>${pedalActions().map(([a, l]) => {
        const keys = Object.entries(pedal).filter(([, v]) => v === a).map(([k]) => k);
        return `<tr data-act="${a}"><th>${l}</th><td>${keys.map(k => `<span class="pd-key">${esc(keyLabel(k))}<button class="sm" data-p="rm" data-k="${esc(k)}" aria-label="${esc(msg('chart.unbind',{key:keyLabel(k)}))}">${icon('x')}</button></span>`).join(' ') || `<span class="small">${PRACTICE[a] ? msg('chart.keyName',{key:PRACTICE[a]!}) : msg('chart.default')}</span>`}</td>
          <td><button class="sm${assigning === a ? ' pri' : ''}" data-p="set" data-a="${a}">${assigning === a ? msg('chart.pressNow') : msg('chart.assign')}</button></td></tr>`;
      }).join('')}</tbody></table>
      <p class="small">${msg('chart.keysNote')}</p>
      <p class="small">${msg('chart.autoNote')}</p>
      ${midiPart()}`;
    if (focus) d.querySelector<HTMLElement>(`[data-p="${focus}"]`)?.focus({ preventScroll: true });
  };
  /** A key arrived (a keyboard key, or a MIDI note, controller or program change): show it, or assign it. */
  const got = (k: string) => {
    last = k;
    if (assigning) {
      for (const [kk, v] of Object.entries(pedal)) if (kk === k || v === undefined) delete pedal[kk];
      pedal[k] = assigning; assigning = null; store(LS_PEDAL, pedal);
      toast(msg('chart.assigned',{key:keyLabel(k),action:pedalActions().find(a => a[0] === pedal[k])![1]}), 2500, 'nod');
    }
    draw();
  };
  draw();
  const unlearn = midiLearn(got), unwatch = onMidi(draw);
  d.addEventListener('keydown', e => {
    const k = keyName(e);
    if (e.key === 'Escape') return; // closes the dialog
    if (e.key === 'Tab' || (e.target as HTMLElement).closest('select') || ((e.key === 'Enter' || e.key === ' ') && !assigning && (e.target as HTMLElement).closest('button'))) return;
    e.preventDefault();
    got(k);
  });
  d.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-p]');
    if (!b || b.tagName === 'SELECT') return;
    if (b.dataset.p === 'x') d.close();
    if (b.dataset.p === 'set') { assigning = b.dataset.a as PedalAction; draw(); d.querySelector<HTMLElement>(`[data-p=set][data-a="${assigning}"]`)?.focus() }
    if (b.dataset.p === 'rm') { delete pedal[b.dataset.k!]; store(LS_PEDAL, pedal); draw() }
    if (b.dataset.p === 'reset') { pedal = {}; store(LS_PEDAL, pedal); draw() }
    if (b.dataset.p === 'midi') void midiStart();
    if (b.dataset.p === 'midiOff') midiStop();
  });
  d.addEventListener('change', e => {
    const el = e.target as HTMLSelectElement;
    if (el.dataset.p === 'midiOut') setMidiPrefs({ out: el.value });
    if (el.dataset.p === 'midiCh') setMidiPrefs({ ch: Number(el.value) || 1 });
    if (el.dataset.p === 'midiFrom') setMidiPrefs({ from1: el.value === '1' });
  });
  d.addEventListener('close', () => { unlearn(); unwatch(); d.remove() });
  document.body.append(d);
  overlay({ kind: 'panel', root: d });
}

/**
 * MIDI on the Pedaal page (M61): opt-in on this device. Without Web MIDI
 * (Safari, on iPhone and iPad as on a Mac) one line says so and what works.
 */
function midiPart(): string {
  const head = `<h3 id="pdMidiT">${icon('sliders')} MIDI</h3>`;
  if (!midiSupported()) return `<section class="pd-midi" id="pdMidi" data-midi="none" aria-labelledby="pdMidiT">${head}<p class="small">${msg('midi.none')}</p></section>`;
  const st = midiState();
  if (st !== 'on') return `<section class="pd-midi" id="pdMidi" data-midi="${st}" aria-labelledby="pdMidiT">${head}
    <p class="small">${msg(st === 'denied' ? 'midi.denied' : 'midi.offHint')}</p>
    <button class="sm" data-p="midi"${st === 'asking' ? ' disabled' : ''}>${msg(st === 'asking' ? 'midi.asking' : 'midi.start')}</button></section>`;
  const p = midiPrefs(), ins = midiInputs(), outs = midiOutputs();
  const opt = (v: string, l: string, on: boolean) => `<option value="${esc(v)}"${on ? ' selected' : ''}>${esc(l)}</option>`;
  const gone = p.out && !outs.some(o => o.id === p.out);
  return `<section class="pd-midi" id="pdMidi" data-midi="on" aria-labelledby="pdMidiT">${head}
    <p class="small" id="pdMidiIn">${ins.length ? msg('midi.inputs', { names: ins.map(i => i.name).join(', ') }) : msg('midi.noInputs')}</p>
    <label class="pd-row">${msg('midi.out')}<select data-p="midiOut" id="pdMidiOut">${opt('', msg('midi.noOut'), !p.out)}${outs.map(o => opt(o.id, o.name, o.id === p.out)).join('')}${gone ? opt(p.out, msg('midi.gone'), true) : ''}</select></label>
    ${p.out ? `<div class="pd-row2"><label class="pd-row">${msg('midi.ch')}<select data-p="midiCh" id="pdMidiCh">${Array.from({ length: 16 }, (_, i) => opt(String(i + 1), String(i + 1), p.ch === i + 1)).join('')}</select></label>
    <label class="pd-row">${msg('midi.from')}<select data-p="midiFrom" id="pdMidiFrom">${opt('1', msg('midi.from1'), p.from1)}${opt('0', msg('midi.from0'), !p.from1)}</select></label></div>` : ''}
    <p class="small">${msg('midi.outHint')}</p>
    <button class="sm" data-p="midiOff">${msg('midi.stop')}</button></section>`;
}
