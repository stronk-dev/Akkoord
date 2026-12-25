import { PHONE } from './widths.ts';
import { t as uiText, uiAttribute } from './i18n.ts';
// The listening volume: one per device (localStorage), shared by every player
// of band audio: the recording and take player (recplayer.ts, with the mini
// player and Nu speelt), Meespelen (the dock, its stems and Meezingen), and
// every other <audio> that plays band audio (jam tracks, takes on a sessie
// card, …). The click of the metronome keeps its own volume ("Klik").
//
// The route: element → MediaElementSource → (the player's own chain: the
// recording's levels, a stem's gain) → the master gain → destination. Above
// 100 % a limiter (a DynamicsCompressor set as a limiter) sits between the
// master gain and the destination, so a boosted quiet rehearsal does not clip;
// at or below 100 % it is left out and the signal is exactly as before. Web
// Audio because iOS ignores an element's volume (only mute works there).
//
// An element is routed through Web Audio only once it needs to be: a boost
// above 100 %, turning down on iOS (where the element's volume is ignored),
// stems (their mixer), or when the recording player applies levels. On other
// devices 0–100 % is the element's own volume. At 100 % a plain recording plays from the plain element,
// exactly as before (and keeps playing on a locked iPhone, which suspends Web
// Audio in the background). A MediaElementSource can be made once per element
// ever: it is kept here and reused. Mute is the master gain (routed) or the
// element's muted flag (not routed). The context starts suspended until a user
// gesture: every pointer or key press resumes it.
//
// The control (volHtml): a speaker button (mute; double-click or long-press:
// back to 100 %) and a slider of 0–200 %. In tight bars (vc-pop, or vc-auto
// on a phone) the button opens the slider in a small popover instead. Any
// element marked data-lv-scope is a player: with the focus in it, ↑/↓ change
// the volume by 5 %. YouTube gets the same volume through its API, capped at
// 100 % (data-lv-cap); Spotify's API has no volume (data-lv-off says so).

import { load, store, toast, anchorPopup, esc } from './core.ts';
import { icon } from './icons.ts';
import * as V from '../music/volume.ts';
import { verb, byPointer } from './touch.ts';

const LS = 'akkoord.listen';
const saved = load<{ v?: unknown; m?: unknown }>(LS, {});
let vol = V.clampVol(saved.v ?? 1), muted = saved.m === true;
const subs = new Set<() => void>();

export const listenVol = () => vol;
export const listenMuted = () => muted;
/** The gain the music plays at now (0 when muted). */
export const listenGain = () => V.gainOf(vol, muted);
/** Called on every change; returns the unsubscribe. */
export function onListen(f: () => void): () => void { subs.add(f); return () => { subs.delete(f) } }

function changed() {
  store(LS, { v: vol, m: muted });
  apply();
  drawAll();
  for (const f of subs) f();
}
export function setListenVol(v: number) {
  const n = V.clampVol(v);
  if (n === vol && !(muted && n > 0)) return;
  vol = n;
  if (n > 0) muted = false; // moving the slider up is wanting to hear it
  changed();
}
export function setListenMuted(m: boolean) { if (m !== muted) { muted = m; changed() } }
/** Back to 100 %, not muted. */
export function resetListen() { vol = 1; muted = false; changed() }
export function stepListen(dir: 1 | -1) { setListenVol(V.stepVol(vol, dir)) }

// ---------- the bus ----------
let ctx: AudioContext | null = null, master: GainNode | null = null, lim: DynamicsCompressorNode | null = null, limOn = false, tap: AnalyserNode | null = null;
const nodes = new WeakMap<HTMLMediaElement, MediaElementAudioSourceNode>();
const own = new WeakMap<HTMLMediaElement, GainNode>(); // a player's own gain for the element (stems), for the test hook
const managed = new Set<HTMLMediaElement>();
const weMuted = new WeakSet<HTMLMediaElement>(), weVol = new WeakSet<HTMLMediaElement>();

/** The shared listening context (made on first use; null without Web Audio). */
export function listenCtx(): AudioContext | null {
  if (ctx) return ctx;
  try {
    const AC = window.AudioContext ?? (window as any).webkitAudioContext;
    if (!AC) return null;
    ctx = new AC() as AudioContext;
    master = ctx.createGain();
    lim = ctx.createDynamicsCompressor();
    // A limiter: no knee, a hard ratio, fast attack, just under full scale.
    lim.threshold.value = V.LIMIT.threshold; lim.knee.value = 0; lim.ratio.value = V.LIMIT.ratio; lim.attack.value = 0.002; lim.release.value = 0.1;
    lim.connect(ctx.destination);
    master.connect(ctx.destination); limOn = false;
    applyBus();
  } catch { ctx = null; master = null; lim = null }
  return ctx;
}
/** Resume the context (a user gesture; a play). */
export function listenResume() { if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {}) }
/** Where a player's own chain ends: the master gain (null without Web Audio). */
export function busIn(): AudioNode | null { return listenCtx() ? master : null }

/** Our own files (and local blobs): a MediaElementSource of anything else plays silence. */
function routable(el: HTMLMediaElement): boolean {
  const s = el.currentSrc || el.src;
  if (!s) return true;
  try { const u = new URL(s, location.href); return u.protocol === 'blob:' || u.protocol === 'data:' || u.origin === location.origin } catch { return false }
}
/**
 * The element's MediaElementSource, made once and reused (connected to the
 * master gain when new). A player with its own chain disconnects it and
 * connects it to its chain, which ends at busIn(). Null without Web Audio.
 */
export function mediaNode(el: HTMLMediaElement): MediaElementAudioSourceNode | null {
  const have = nodes.get(el);
  if (have) return have;
  const c = listenCtx();
  if (!c || !master || !routable(el)) return null;
  try {
    const n = c.createMediaElementSource(el);
    n.connect(master);
    nodes.set(el, n);
    if (weMuted.has(el)) { el.muted = false; weMuted.delete(el) }
    if (weVol.has(el)) { el.volume = 1; weVol.delete(el) }
    return n;
  } catch { return null }
}
export const routed = (el: HTMLMediaElement) => nodes.has(el);
/** A player's own gain node for an element (stems): reported by the test hook. */
// iOS ignores an element's volume (it reads back as 1): that is the one place 0–100 % needs Web Audio.
let volWorks: boolean | null = null;
export function elVolumeWorks() {
  if ((globalThis as { akForceIOSVol?: boolean }).akForceIOSVol) return false; // e2e: the iOS path on desktop Chromium
  if (volWorks === null) { try { const a = document.createElement('audio'); a.volume = 0.5; volWorks = Math.abs(a.volume - 0.5) < 0.01 } catch { volWorks = false } }
  return volWorks;
}
export function tagGain(el: HTMLMediaElement, g: GainNode) { own.set(el, g) }

/** Let the listening volume govern this element (any <audio> of band audio; done on its first play too). */
export function manage(el: HTMLMediaElement) {
  if (el.dataset.listen === 'own') return;
  managed.add(el);
  applyEl(el);
}
function applyEl(el: HTMLMediaElement) {
  if (nodes.has(el)) return; // the master gain does it
  const g = listenGain();
  // Web Audio only when the element cannot do it itself: a boost above 100 %, or
  // turning down where the element's volume is ignored (iOS). Elsewhere 0–100 %
  // is the element's own volume, which keeps playing in the background and on a
  // locked screen like any media player.
  if (vol !== 1 && !muted && !el.paused && (vol > 1 || !elVolumeWorks()) && mediaNode(el)) { listenResume(); return }
  if (muted || g === 0) { if (!el.muted) { el.muted = true; weMuted.add(el) } }
  else if (weMuted.has(el)) { el.muted = false; weMuted.delete(el) }
  // Not routed (no Web Audio, or not playing yet): the element's own volume, where it works (not iOS).
  // Left alone at 100 % (a native player's own slider keeps what was set there), unless we changed it.
  const want = Math.min(1, g || 1);
  if (want === 1 && !weVol.has(el)) return;
  try { el.volume = want } catch { /* read-only on iOS */ }
  if (want === 1) weVol.delete(el); else weVol.add(el);
}
// Exclusive local playback passes through one optional shifter after its
// mixer, before the boost limiter. Never put a metronome or iframe through it.
let shift: AudioWorkletNode | null = null;
function routeOutput() {
  if (!ctx || !master || !lim) return;
  master.disconnect();
  const end = shift ?? master;
  if (shift) { shift.disconnect(); master.connect(shift) }
  end.connect(limOn ? lim : ctx.destination);
  if (tap && !limOn) end.connect(tap);
}
export function pitchOutput(node: AudioWorkletNode | null) {
  if (node === shift) return;
  shift?.disconnect();
  shift = node;
  routeOutput();
}
function applyBus() {
  if (!ctx || !master || !lim) return;
  // Through the limiter, its automatic makeup gain is divided out: below the threshold 150 % is 150 %.
  const boost = V.boosts(vol, muted), g = listenGain() / (boost ? V.makeup() : 1);
  master.gain.setTargetAtTime(g, ctx.currentTime, 0.015);
  if (boost !== limOn) {
    limOn = boost;
    routeOutput();
  }
}
function apply() {
  applyBus();
  for (const el of managed) {
    if (!el.isConnected && el.paused && el.id !== 'recAudio') { managed.delete(el); continue }
    applyEl(el);
  }
}

// ---------- the control ----------
export interface VolOpts {
  /** 'inline' (button + slider), 'pop' (button, the slider pops out), 'auto' (inline, pop on a phone). */
  kind?: 'inline' | 'pop' | 'auto';
  /** The player cannot go above 100 % (YouTube). */
  cap?: string;
  /** The player has no volume we can set (Spotify): the reason, shown instead. */
  off?: string;
  /** A visible label next to the button ("Muziek"). */
  label?: string;
  id?: string;
}
const phone = matchMedia(PHONE);
const isPop = (el: HTMLElement) => el.classList.contains('vc-pop') || (el.classList.contains('vc-auto') && phone.matches);
const ICONS = { off: 'voloff', low: 'vollow', mid: 'volmid', high: 'volhigh' } as const;
const btnIcon = () => icon(ICONS[V.level(vol, muted)]);
function tipOf(el: HTMLElement): string {
  if (el.dataset.lvOff) return el.dataset.lvOff;
  const now = `${uiText('uiOpnames.volume')}: ${V.volText(capped(el), muted)}`;
  const cap = el.dataset.lvCap ? ` ${el.dataset.lvCap}` : '';
  return isPop(el) && !el.classList.contains('vc-in')
    ? `${now}. ${verb('click')} ${uiText('uiOpnames.voorDeSchuif')} ${byPointer(uiText('musicMsg.double'), uiText('musicMsg.hold'))}${uiText('uiOpnames.terugNaar100')}${cap}`
    : `${now}. ${verb('click')}: ${muted ? uiText('uiOpnames.geluidAan') : uiText('uiOpnames.geluidUit')}; ${byPointer(uiText('musicMsg.double'), uiText('musicMsg.hold'))}${uiText('uiOpnames.terugNaar100')}${cap}`;
}
const capped = (el: HTMLElement) => (el.dataset.lvCap ? Math.min(1, vol) : vol);

/** The control's HTML, drawn with the current state; it follows every change. */
export function volHtml(o: VolOpts = {}): string {
  const kind = o.kind ?? 'auto', max = o.cap ? 100 : 200;
  const t = document.createElement('template');
  t.innerHTML = `<span class="vc vc-${kind}${o.off ? ' vc-off' : ''}"${o.id ? ` id="${esc(o.id)}"` : ''} data-lv${o.cap ? ` data-lv-cap="${esc(o.cap)}"` : ''}${o.off ? ` data-lv-off="${esc(o.off)}"` : ''}>`
    + `${o.label ? `<span class="vc-l" aria-hidden="true">${esc(o.label)}</span>` : ''}<button type="button" class="sm vc-b" data-lvb${o.off ? ' aria-disabled="true"' : ''}></button>`
    + `<span class="vc-s"><input type="range" class="vc-r" min="0" max="${max}" step="1" aria-label="${uiAttribute('uiOpnames.volume')}${o.label ? ` (${esc(o.label.toLowerCase())})` : ''}">${max === 200 ? '<i class="vc-100" aria-hidden="true"></i>' : ''}<output class="vc-o" aria-hidden="true"></output></span></span>`;
  drawOne(t.content.firstElementChild as HTMLElement);
  return t.innerHTML;
}
/** Bring every control on the page up to date. */
function drawAll() { for (const el of document.querySelectorAll<HTMLElement>('[data-lv]')) drawOne(el) }
function drawOne(el: HTMLElement) {
  const b = el.querySelector<HTMLElement>('[data-lvb]'), r = el.querySelector<HTMLInputElement>('.vc-r'), o = el.querySelector('.vc-o');
  const off = !!el.dataset.lvOff, pop = isPop(el) && !el.classList.contains('vc-in');
  if (b) {
    const ic = V.level(vol, muted);
    if (b.dataset.ic !== ic) { b.dataset.ic = ic; b.innerHTML = btnIcon() }
    b.dataset.tip = tipOf(el);
    if (pop) { b.setAttribute('aria-label', off ? uiText('uiOpnames.volumeNietInTeStellen') : `${uiText('uiOpnames.volume')}, ${V.volText(capped(el), muted)}`); b.setAttribute('aria-haspopup', 'dialog'); b.setAttribute('aria-expanded', String(popFor === el)); b.removeAttribute('aria-pressed') }
    else { b.setAttribute('aria-label', uiText('uiOpnames.geluidUit2')); b.setAttribute('aria-pressed', String(muted)); b.removeAttribute('aria-haspopup'); b.removeAttribute('aria-expanded') }
  }
  el.classList.toggle('vc-muted', muted);
  el.classList.toggle('vc-boost', !muted && vol > 1 && !el.dataset.lvCap);
  if (r) {
    const max = +r.max, p = Math.min(max, V.pct(vol));
    if (+r.value !== p || !r.hasAttribute('value')) { r.value = String(p); r.setAttribute('value', String(p)) }
    r.setAttribute('aria-valuetext', off ? el.dataset.lvOff! : V.volText(capped(el), muted));
    r.disabled = off;
  }
  if (o) o.textContent = `${Math.min(r ? +r.max : 200, V.pct(vol))} %`;
}

// The popover: one for the app, a full control (mute + slider), next to the button that opened it.
let pop: HTMLElement | null = null, popFor: HTMLElement | null = null;
function openPop(trigger: HTMLElement) {
  if (popFor === trigger) { closePop(); return }
  closePop();
  pop = document.createElement('div');
  pop.id = 'lvPop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'Volume');
  const cap = trigger.dataset.lvCap;
  pop.innerHTML = volHtml({ kind: 'inline', cap }).replace('class="vc vc-inline', 'class="vc vc-inline vc-in');
  if (trigger.closest('#sing')) pop.classList.add('vc-dark');
  document.body.append(pop);
  popFor = trigger;
  drawAll();
  anchorPopup(pop, trigger.getBoundingClientRect(), { align: 'end' });
  pop.querySelector<HTMLInputElement>('.vc-r')?.focus({ preventScroll: true });
}
function closePop(focusBack = false) {
  if (!pop) return;
  const f = popFor;
  pop.remove(); pop = null; popFor = null;
  drawAll();
  if (focusBack) f?.querySelector<HTMLElement>('[data-lvb]')?.focus({ preventScroll: true });
}

let press = 0, pressed = false;
function longPress(e: PointerEvent, el: HTMLElement) {
  clearTimeout(press); pressed = false;
  if (e.button > 0 || el.dataset.lvOff) return;
  const x0 = e.clientX, y0 = e.clientY;
  press = window.setTimeout(() => { pressed = true; resetListen(); toast(uiText('uiOpnames.volumeTerugOp100'), 1500) }, 600);
  const stop = () => { clearTimeout(press); removeEventListener('pointerup', stop, true); removeEventListener('pointercancel', stop, true); removeEventListener('pointermove', mv, true) };
  const mv = (m: PointerEvent) => { if (Math.hypot(m.clientX - x0, m.clientY - y0) > 6) stop() };
  addEventListener('pointerup', stop, true); addEventListener('pointercancel', stop, true); addEventListener('pointermove', mv, true);
}

/** Keys anywhere in a player (data-lv-scope): ↑/↓ the volume. Not while typing, on a slider, a list or a menu (their own arrows). */
function scopeKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  const t = e.target as HTMLElement;
  if (!t?.closest?.('[data-lv-scope]') || t.closest('input,textarea,select,audio,video,[contenteditable]:not([contenteditable=false]),[role=slider],[role=listbox],[role=menu],[role=menuitem],[role=option],[role=radiogroup],[role=tab]')) return;
  e.preventDefault();
  stepListen(e.key === 'ArrowUp' ? 1 : -1);
  flash(t.closest<HTMLElement>('[data-lv-scope]')!);
}
/** A short "Volume 105 %" near the player's control after a key. */
let flashT = 0;
function flash(scope: HTMLElement) {
  const c = scope.querySelector<HTMLElement>('[data-lv]') ?? scope;
  let f = document.getElementById('lvFlash');
  if (!f) { f = Object.assign(document.createElement('div'), { id: 'lvFlash' }); f.setAttribute('role', 'status'); document.body.append(f) }
  f.textContent = `${uiText('uiOpnames.volume')} ${V.volText(vol, muted)}`;
  f.hidden = false;
  anchorPopup(f, c.getBoundingClientRect(), { align: 'end' });
  clearTimeout(flashT); flashT = window.setTimeout(() => { f!.hidden = true }, 1100);
}
/** One step from a player's own key handler (Meezingen): the same as ↑/↓ in a scope. */
export function keyStep(dir: 1 | -1, scope: HTMLElement) { stepListen(dir); flash(scope) }

const CSS = `
.vc{display:inline-flex;align-items:center;gap:4px;position:relative;vertical-align:middle}
.vc .vc-b{min-width:32px;padding:0 6px;display:inline-flex;align-items:center;gap:5px}
.vc .vc-b .ic{width:18px;height:18px;flex:none}.vc.vc-muted .vc-b{color:var(--mut)}
.vc .vc-b[aria-pressed=true]{background:var(--card);color:var(--mut);border-color:var(--line)}
.vc .vc-b[aria-disabled=true]{opacity:.45;cursor:not-allowed}
.vc .vc-l{font-size:13px;color:var(--mut)}
.vc .vc-s{position:relative;display:inline-flex;align-items:center;width:110px}
.vc .vc-r{width:100%;min-height:24px;margin:0;padding:0;accent-color:var(--ink);cursor:pointer;background:none;border:0}
.vc .vc-r:disabled{cursor:not-allowed;opacity:.45}
.vc .vc-100{position:absolute;left:calc(8px + (100% - 16px) * .5);top:50%;width:2px;height:12px;margin:-6px 0 0 -1px;border-radius:1px;background:var(--mut);opacity:.55;pointer-events:none}
.vc.vc-boost .vc-r{accent-color:#d9822b}
.vc .vc-o{position:absolute;left:50%;bottom:calc(100% + 4px);transform:translateX(-50%);background:var(--ink);color:var(--bg);font-size:12px;font-weight:600;font-variant-numeric:tabular-nums;padding:2px 7px;border-radius:6px;white-space:nowrap;pointer-events:none;opacity:0;transition:opacity .12s;z-index:2}
.vc .vc-r:focus-visible~.vc-o,.vc .vc-r:active~.vc-o{opacity:1}@media not all and (hover:none) and (pointer:coarse){.vc .vc-s:hover .vc-o{opacity:1}}
.vc-pop .vc-s{display:none}
@media (max-width:700px){.vc-auto .vc-s{display:none}}
#lvPop{position:fixed;z-index:90;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:12px;box-shadow:0 10px 30px rgba(0,0,0,.22);padding:8px 10px}
#lvPop .vc-s{display:inline-flex;width:min(200px,60vw)}#lvPop .vc-o{position:static;transform:none;opacity:1;background:none;color:var(--ink);padding:0 0 0 6px;min-width:3.6em;text-align:right}
#lvPop .vc{gap:6px}#lvPop .vc-r{min-height:32px}
#lvPop.vc-dark{background:#1b1917;color:#f4efe9;border-color:#3a3631}#lvPop.vc-dark .vc-o{color:#f4efe9}#lvPop.vc-dark button{color:inherit;background:#26231f;border-color:#3a3631}
.vcrow{display:flex;align-items:center;gap:6px 10px;flex-wrap:wrap}.vcrow>:first-child{margin-right:auto}
#lvFlash{position:fixed;z-index:90;background:var(--ink);color:var(--bg);font-size:13px;font-weight:600;font-variant-numeric:tabular-nums;padding:4px 9px;border-radius:8px;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.25)}
#lvFlash[hidden]{display:none}
@media print{#lvPop,#lvFlash,.vc{display:none!important}}`;

export function initListen() {
  document.head.append(Object.assign(document.createElement('style'), { id: 'listenCss', textContent: CSS }));
  // Every <audio> that plays band audio follows the listening volume (on its first play).
  document.addEventListener('play', e => { const el = e.target; if (el instanceof HTMLAudioElement) { manage(el); listenResume() } }, true);
  // A user gesture resumes the context (iOS starts it suspended); with a volume other than 100 % it is made ready.
  const unlock = () => { if (ctx) listenResume(); else if (vol !== 1 && !muted) listenCtx() };
  for (const ev of ['pointerdown', 'keydown', 'touchend']) addEventListener(ev, unlock, { capture: true, passive: true });
  document.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('[data-lvb]');
    if (pop && !t.closest('#lvPop') && popFor && !popFor.contains(t)) closePop();
    if (!b) return;
    const el = b.closest<HTMLElement>('[data-lv]')!;
    e.preventDefault();
    if (pressed) { pressed = false; return } // the long press reset it
    if (el.dataset.lvOff) { toast(el.dataset.lvOff, 5000); return }
    if (isPop(el) && !el.classList.contains('vc-in')) { openPop(el); return }
    setListenMuted(!muted);
  });
  document.addEventListener('dblclick', e => {
    const el = (e.target as HTMLElement).closest<HTMLElement>('[data-lv]');
    if (!el || el.dataset.lvOff) return;
    e.preventDefault();
    resetListen();
  });
  document.addEventListener('pointerdown', e => {
    const t = e.target as HTMLElement;
    if (pop && !t.closest('#lvPop') && !(popFor && popFor.contains(t))) closePop();
    const h = t.closest<HTMLElement>('[data-lvb],.vc-r');
    if (h) longPress(e, h.closest<HTMLElement>('[data-lv]')!);
  }, true);
  document.addEventListener('input', e => {
    const r = (e.target as HTMLElement).closest<HTMLInputElement>('.vc-r');
    if (!r) return;
    clearTimeout(press); // dragging is not a long press
    setListenVol(V.snapVol(+r.value / 100));
  });
  // On the slider: arrows in 5 % steps (not the range's 1 %), and no other handler gets them (seeking,
  // paging, Meezingen): on the window in the capture phase, registered before the others (main.ts).
  addEventListener('keydown', e => {
    const r = (e.target as HTMLElement).closest?.<HTMLInputElement>('.vc-r');
    if (r) {
      const up = e.key === 'ArrowUp' || e.key === 'ArrowRight' || e.key === 'PageUp', down = e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'PageDown';
      if (up || down || e.key === 'Home' || e.key === 'End') {
        e.preventDefault(); e.stopImmediatePropagation();
        if (r.disabled) return;
        if (e.key === 'Home') setListenVol(0); else if (e.key === 'End') setListenVol(+r.max / 100);
        else setListenVol(Math.min(+r.max / 100, V.stepVol(vol, up ? 1 : -1)));
        return;
      }
    }
    if (e.key === 'Escape' && pop) { e.preventDefault(); e.stopImmediatePropagation(); closePop(true) }
  }, true);
  addEventListener('keydown', scopeKey);
  addEventListener('resize', () => closePop());
  phone.addEventListener('change', () => { closePop(); drawAll() });
  // Another tab changed it.
  addEventListener('storage', e => {
    if (e.key !== LS) return;
    const s = load<{ v?: unknown; m?: unknown }>(LS, {});
    vol = V.clampVol(s.v ?? 1); muted = s.m === true;
    apply(); drawAll(); for (const f of subs) f();
  });
  // For the browser tests: what the bus does now.
  (window as any).akListen = {
    state: () => ({ vol, muted, gain: listenGain(), ctx: ctx?.state ?? null, master: master ? master.gain.value : null, limiter: limOn }),
    probe: (el: HTMLMediaElement) => ({ routed: nodes.has(el), own: own.get(el)?.gain.value ?? null, muted: el.muted, volume: el.volume }),
    /** RMS of what reaches the destination (an analyser on the last node: the limiter or the master gain; made on first use). */
    rms: async () => {
      if (!ctx || !master || !lim) return null;
      if (!tap) { tap = ctx.createAnalyser(); tap.fftSize = 2048; lim.connect(tap); if (!limOn) (shift ?? master).connect(tap); await new Promise(r => setTimeout(r, 120)) }
      const b = new Float32Array(tap.fftSize); tap.getFloatTimeDomainData(b);
      let s = 0; for (const x of b) s += x * x;
      return Math.sqrt(s / b.length);
    },
  };
}
