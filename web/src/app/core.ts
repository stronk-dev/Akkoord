// Shared app plumbing: DOM helpers, API, storage, settings, toasts, inspector.

import { useInstrument } from '../music/instrument.ts';
import { icon } from './icons.ts';
import { effective, type Doc } from './prefsync.ts';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const uid = () => Math.random().toString(36).slice(2, 10);

/** Membership tier in a band (docs/DESIGN.md §10 Tiers): wacht = joined, waiting for a second lid's OK. */
export type Tier = 'lid' | 'invaller' | 'aanhang' | 'wacht';
export interface MyBand { id: number; name: string; slug: string; logo?: number; member: number; instrument?: string; unread: number; tier?: Tier }
export interface Me { id: number; name: string; workspace: { id: number; name: string; slug?: string }; avatar?: number; roles?: string[];
  account?: number; bands?: MyBand[]; instrument?: string; tier?: Tier }

// ---------- the band of this tab (docs/BANDS.md) ----------
// A person can be in several bands. Each tab is in one, named by its URL:
// /b/{slug}/liedjes/12. Code keeps using bare paths ('/liedjes/12',
// '/api/songs'): history and fetch add the band here, and here() gives the
// path without it.
const BAND_RE = /^\/b\/([a-z0-9-]{1,64})(?=\/|$)/;
let bandSlug = BAND_RE.exec(location.pathname)?.[1] ?? '';
/** The band this tab is in ('' before sign-in or on public pages). */
export const band = () => bandSlug;
export function setBand(slug: string) { bandSlug = slug }
/** location.pathname without the /b/{slug} prefix. */
export const here = () => location.pathname.replace(BAND_RE, '') || '/';
/** Paths that are the person's, not a band's: never prefixed. */
const ACCOUNT_API = /^\/api\/(b\/|account|devices|recover|logout|bands(?:\/|$|\?)|me\/settings|me\/agenda|join|claim|invites\/|s\/|pair)/;
/** An /api path for this tab's band: /api/b/{slug}/… */
export function bp(path: string): string {
  if (!bandSlug || !path.startsWith('/api/') || ACCOUNT_API.test(path)) return path;
  return '/api/b/' + bandSlug + path.slice(4);
}
/** An app path for this tab's band: /b/{slug}/… (public link pages stay as they are). */
export function pagePath(path: string): string {
  if (!bandSlug || !path.startsWith('/') || path.startsWith('/b/') || path.startsWith('/api/') || /^\/(i|d|s|ruimte|koppel)\//.test(path)) return path;
  return '/b/' + bandSlug + (path === '/' ? '' : path);
}
for (const k of ['pushState', 'replaceState'] as const) {
  const orig = history[k].bind(history);
  history[k] = (data: unknown, unused: string, url?: string | URL | null) => orig(data, unused, typeof url === 'string' ? pagePath(url) : url);
}
{
  const orig = window.fetch.bind(window);
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => orig(typeof input === 'string' ? bp(input) : input, init);
}
export interface ApiRes<T = any> { ok: boolean; status: number; j: T }

// ---------- mascot: the header pick reacts to what happens ----------
export type Mood = 'idle' | 'strum' | 'nod' | 'shake' | 'sing' | 'wink';
let busyN = 0, busyT = 0, strumming = false;
/** Play a one-shot mood on every reacting mascot (ms=0: until the next call). */
export function mascot(s: Mood, ms?: number) {
  if (s !== 'strum') strumming = false;
  for (const m of document.querySelectorAll<any>('akkoord-mascot[data-react]')) m.play?.(s, ms);
}
function busy(d: number) {
  busyN = Math.max(0, busyN + d);
  clearTimeout(busyT);
  if (busyN > 0 && !strumming) busyT = window.setTimeout(() => { strumming = true; mascot('strum', 0); strumming = true }, 350);
  if (busyN === 0 && strumming) { strumming = false; mascot('idle', 0) }
}

/** This page's id on the live channel, so it can skip its own echoes. */
export const clientId = Math.random().toString(36).slice(2, 12);

/** Set by offline.ts: tells whether a response came from the network (kept here to avoid an import cycle). */
let netHook: (fromNetwork: boolean) => void = () => {};
export const setNetHook = (f: typeof netHook) => { netHook = f };

const otherBand = (path: string) => { const m = /^\/api\/b\/([a-z0-9-]+)\//.exec(path); return !!m && m[1] !== (bandSlug || app.me?.workspace.slug) };
export async function api<T = any>(method: string, path: string, body?: unknown, quiet = false): Promise<ApiRes<T>> {
  const identity = owner();
  const mut = !quiet && method !== 'GET';
  if (mut) busy(1);
  try {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), 'X-Akkoord': '1', 'X-Akkoord-Client': clientId,
        // The owner names this tab's member; a call into another of my bands
        // (/api/b/{other}/…) is another member of mine, so it goes without.
        ...(app.me && !otherBand(path) ? { 'X-Akkoord-Owner': owner() } : {}) },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j: any = null;
    try { j = await r.json() } catch { /* empty */ }
    if (identity && identity !== owner()) return { ok:false, status:401, j:null as T };
    if (r.status === 401 && app.me) { app.me = null; emit('me') }
    if (r.status === 404 && j?.band === false && bandSlug && app.me) bandLost(bandSlug);
    netHook(!r.headers.get('X-Akkoord-Offline'));
    return { ok: r.ok, status: r.status, j };
  } catch { netHook(false); return { ok: false, status: 0, j: null as T } }
  finally { if (mut) busy(-1) }
}

export const load = <T>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v ?? d } catch { return d } };
export const store = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); return true } catch { return false } };

// ---------- settings: per account (with device overrides), applied everywhere ----------
export interface Settings {
  // grips
  instrument: string; // music/instrument.ts id: guitar, guitar7, bass, bass5, ukulele, bariuke
  lefty: boolean;
  lab: 'g' | 'i' | 'n' | '-'; // dot labels: fingers, intervals, notes, none
  diaSize: number; // grip diagram scale, 0.5 .. 3
  // sheet (screen, print, stage)
  grips: 'top' | 'sections' | 'off'; // where grip diagrams go on the sheet
  textSize: 'compact' | 'normal' | 'large' | 'xl';
  hideTabs: boolean;
  maxPages: number;
  columns: 'auto' | '1' | '2';
  paper: 'a4' | 'letter';
  margin: 'narrow' | 'normal' | 'wide';
  // chords
  accidentals: 'auto' | 'sharp' | 'flat';
  capoView: 'shapes' | 'sounding'; // with a capo: the shapes you play, or what sounds
  hNotation: boolean;
  chordColor: 'red' | 'blue' | 'ink';
  chordBold: boolean;
  // app
  theme: 'auto' | 'light' | 'dark';
  stageScale: number; // stage text size factor
  stageLayout: 'auto' | 'pages' | 'scroll'; // auto: scroll when portrait, pages when landscape
}
// Settings follow the account (prefs.ts syncs, prefsync.ts merges): defaults,
// then the account's document (cached here), then this device's overrides for
// the settings that depend on the screen ("alleen op dit apparaat").
const LS_SET = 'akkoord.settings'; // the account's document (before Dec 2026: this device's settings)
const LS_DEV = 'akkoord.settings.device'; // device-only overrides, key -> value
export const DEFAULTS: Readonly<Settings> = { instrument: 'guitar', lefty: false, lab: 'g', diaSize: 1, grips: 'top', textSize: 'normal', hideTabs: false, maxPages: 2, columns: 'auto',
  paper: 'a4', margin: 'normal', accidentals: 'auto', capoView: 'shapes', hNotation: false, chordColor: 'red', chordBold: true, theme: 'auto', stageScale: 1, stageLayout: 'auto' };
/** Settings that may differ per device (they depend on the screen). */
export const SCREEN_KEYS: (keyof Settings)[] = ['diaSize', 'textSize', 'maxPages', 'columns', 'stageLayout', 'stageScale', 'theme'];
function loadAccount(): Doc {
  const d: Doc = {};
  const old = load<any>('akkoordkaart.v1', null)?.view; // the original app's view settings
  if (old) { d.lefty = !!old.lefty; if (['g', 'i', 'n', '-'].includes(old.lab)) d.lab = old.lab }
  const sv = load<any>('akkoord.songs.view', null); // the old songs page's print options
  if (sv?.maxp) d.maxPages = +sv.maxp || 2;
  if (sv?.cols) d.columns = sv.cols;
  const saved = load<any>(LS_SET, {});
  if (saved.printGrips === false && !saved.grips) saved.grips = 'off';
  delete saved.printGrips;
  if (typeof saved.diaSize === 'string') saved.diaSize = ({ s: 0.75, m: 1, l: 1.3 } as any)[saved.diaSize] ?? 1;
  return { ...d, ...saved };
}
/** The account's settings document as this device knows it (may hold keys from newer versions). */
export const account: Doc = loadAccount();
/** This device's overrides; a key present here is "alleen op dit apparaat". */
export const device: Doc = load<Doc>(LS_DEV, {});
/** Settings this band sets for the person (only the instrument, docs/BANDS.md Q4). */
const bandOver: Doc = {};
const layered = () => effective(DEFAULTS, account, { ...bandOver, ...device });
export const settings: Settings = layered();
useInstrument(settings.instrument);
/** Set by prefs.ts: the account document changed here and should be saved. */
let pushHook: () => void = () => {};
export const setPushHook = (f: () => void) => { pushHook = f };
function applied(prevInstrument: string) {
  Object.assign(settings, layered());
  applyTheme();
  if (settings.instrument !== prevInstrument) useInstrument(settings.instrument);
  emit('settings');
}
/** The instrument of this tab's band ('' = the account's). */
export function setBandInstrument(v: string) {
  const prev = settings.instrument;
  if (v) bandOver.instrument = v; else delete bandOver.instrument;
  applied(prev);
}
let bandInstHook: (v: string) => void = () => {};
/** Set by prefs.ts: the instrument was changed for this band. */
export const setBandInstHook = (f: typeof bandInstHook) => { bandInstHook = f };
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  const prev = settings.instrument;
  if (k === 'instrument' && app.me && !(k in device)) { // per band (Q4): the account's stays the default for other bands
    bandOver.instrument = v; bandInstHook(v as string); applied(prev); return;
  }
  if (k in device) { device[k] = v; store(LS_DEV, device) }
  else { account[k] = v; store(LS_SET, account); pushHook() }
  applied(prev);
}
/** Mark a setting as device-only (keeps its current value here) or let it follow the account again. */
export function setDeviceOnly(k: keyof Settings, only: boolean) {
  const prev = settings.instrument;
  if (only) device[k] = settings[k]; else delete device[k];
  store(LS_DEV, device);
  applied(prev);
}
/** Replace the cached account document (prefs.ts, after a sync). */
export function adoptAccount(doc: Doc) {
  const prev = settings.instrument, before = JSON.stringify(settings);
  for (const k of Object.keys(account)) delete account[k];
  Object.assign(account, doc);
  store(LS_SET, account);
  Object.assign(settings, layered());
  if (JSON.stringify(settings) !== before) applied(prev);
}
const CHORD_COLORS = { red: '#c33620', blue: '#1f45c7', ink: '#141210' };
export function applyTheme() {
  const r = document.documentElement;
  if (settings.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = settings.theme;
  r.style.setProperty('--ak-chord', CHORD_COLORS[settings.chordColor] ?? CHORD_COLORS.red);
  r.style.setProperty('--editor-chord', settings.chordColor === 'ink' ? 'var(--ink)' : settings.chordColor === 'blue' ? 'var(--sup)' : 'var(--accent-text)');
  r.style.setProperty('--ak-chord-w', settings.chordBold ? '700' : '400');
  r.style.setProperty('--dia-w', Math.round(86 * settings.diaSize) + 'px');
}
export const notation = () => ({ accidentals: settings.accidentals, h: settings.hNotation });
/** Options for dia() on screen. */
export const look = () => ({ lefty: settings.lefty, lab: settings.lab, ink: 'var(--ink)', bg: 'var(--bg)', acc: 'var(--acc)' });

// ---------- app state + events ----------
export const app: { me: Me | null } = { me: null };
let lostHook: (slug: string) => void = () => {};
/** Set by main.ts: this tab's band is no longer one of mine (removed, or a wrong link). */
export const onBandLost = (f: typeof lostHook) => { lostHook = f };
function bandLost(slug: string) { lostHook(slug) }
/** me: logged in/out or renamed; profile: my avatar or roles changed; band: the band's profile changed. */
export const owner = () => app.me ? `${app.me.workspace.id}.${app.me.id}` : '';
/** My tier in this tab's band ('lid' when signed out: nothing to hide then). */
export const tier = (): Tier => app.me?.tier ?? 'lid';
/** Lid or invaller: sees the band's songs, setlists, rehearsals and practice. The server enforces it; this only keeps the UI from asking. */
export const full = () => tier() === 'lid' || tier() === 'invaller';
export const TIER_NAME: Record<Tier, string> = { lid: 'Lid', invaller: 'Invaller', aanhang: 'Aanhang', wacht: 'Wacht op goedkeuring' };
export const TIER_HINT: Record<Tier, string> = {
  lid: 'Volwaardig lid: ziet en doet alles, ook uitnodigen en goedkeuren.',
  invaller: 'Speelt mee: teksten, setlijsten, planner, oefenen en opnames. Niet de kanalen “Alleen leden”.',
  aanhang: 'Partners, crew, fans: het kanaal Aanhang, optredens met de titels van de setlijst en opnames die voor aanhang zijn gemarkeerd. Nooit teksten.',
  wacht: 'Nog niet binnen: een tweede lid moet het goedkeuren.',
};
/** A small pill with the tier (lid only when asked: it is the normal case). */
export const tierPill = (t: Tier | undefined, always = false) => !t || (t === 'lid' && !always) ? '' :
  `<span class="tierpill t-${t}" data-tip="${esc(TIER_HINT[t])}">${esc(TIER_NAME[t])}</span>`;
export function removeStored(key: string) { try { localStorage.removeItem(key) } catch { /* storage disabled */ } }
type Ev = 'me' | 'settings' | 'route' | 'profile' | 'band';
const subs: Record<string, Array<() => void>> = {};
export const on = (e: Ev, f: () => void) => { (subs[e] ||= []).push(f) };
export const emit = (e: Ev) => { for (const f of subs[e] || []) f() };

// ---------- toast ----------
let toastT = 0;
/** Short status message. mood: 'nod' for good news from/for the band, 'shake' for problems. */
export function toast(t: string, ms = 5000, mood?: Mood) {
  if (mood) setTimeout(() => mascot(mood), 30);
  const el = $('toast');
  el.textContent = t; el.hidden = !t;
  clearTimeout(toastT);
  if (t) toastT = window.setTimeout(() => { el.hidden = true }, ms);
}

// ---------- inspector: the one contextual panel ----------
let inspReturn: HTMLElement | null = null;
const covering = matchMedia('(max-width:700px)');
function inspectorMode() {
  const box = $('insp');
  if (covering.matches && !box.hidden) {
    box.setAttribute('role','dialog'); box.setAttribute('aria-modal','true');
  } else { box.removeAttribute('role'); box.removeAttribute('aria-modal') }
}
covering.addEventListener('change', inspectorMode);
document.addEventListener('keydown', e => {
  const box = $('insp');
  if (e.key !== 'Tab' || !covering.matches || box.hidden || document.querySelector('dialog[open],.ctx') || !$('stage').hidden) return;
  const items = [...box.querySelectorAll<HTMLElement>('a[href],button,input,textarea,select,summary,[tabindex]')].filter(el => el.tabIndex >= 0 && el.offsetWidth && !el.matches(':disabled'));
  if (!items.length) return;
  const i = items.indexOf(document.activeElement as HTMLElement);
  if (i < 0 || (e.shiftKey ? i === 0 : i === items.length - 1)) {
    e.preventDefault(); items[e.shiftKey ? items.length - 1 : 0].focus();
  }
});
let inspClose: (() => void) | null = null;
export function inspector(title: string, onClose?: () => void): HTMLElement {
  if (inspClose) { const f = inspClose; inspClose = null; f() }
  $('inspT').textContent = title;
  const opening = $('insp').hidden;
  if (opening) inspReturn = document.activeElement as HTMLElement;
  $('insp').hidden = false;
  inspectorMode();
  if (opening) $('inspX').focus({ preventScroll: true });
  document.body.classList.add('insp-open');
  inspClose = onClose ?? null;
  const b = $('inspB');
  b.scrollTop = 0;
  return b;
}
export function inspTitle(t: string) { $('inspT').textContent = t }
export function closeInspector() {
  const restore = $('insp').contains(document.activeElement);
  $('insp').hidden = true;
  inspectorMode();
  if (restore) inspReturn?.focus({ preventScroll: true });
  inspReturn = null;
  document.body.classList.remove('insp-open');
  $('inspB').replaceChildren();
  if (inspClose) { const f = inspClose; inspClose = null; f() }
}
export const inspectorOpen = () => !$('insp').hidden;

/** A draggable divider that sets a width (CSS variable on :root), kept per device.
 *  edge 'right': the handle sits on the panel's right edge; 'left': on its left edge. */
const WIDTHS = 'akkoord.widths';
export function dragWidth(panel: HTMLElement, cssVar: string, def: number, min: number, max: number, edge: 'right' | 'left', tip: string, host: HTMLElement = panel) {
  const saved = load<Record<string, number>>(WIDTHS, {});
  const h = document.createElement('div');
  h.className = 'vgrip'; h.tabIndex = 0;
  h.setAttribute('role', 'separator'); h.setAttribute('aria-orientation', 'vertical'); h.setAttribute('aria-label', tip);
  h.setAttribute('aria-valuemin', String(min)); h.setAttribute('aria-valuemax', String(max));
  const apply = (w: number) => {
    const value = Math.max(min, Math.min(max, Math.round(w)));
    document.documentElement.style.setProperty(cssVar, value + 'px');
    h.setAttribute('aria-valuenow', String(value));
  };
  apply(saved[cssVar] ?? def);
  h.onkeydown = e => {
    if (!['ArrowLeft','ArrowRight','Home','End','Enter'].includes(e.key)) return;
    e.preventDefault();
    const step = (e.key === 'ArrowLeft' ? -10 : 10) * (edge === 'right' ? 1 : -1);
    apply(e.key === 'Enter' ? def : e.key === 'Home' ? min : e.key === 'End' ? max : panel.offsetWidth + step);
    store(WIDTHS, { ...load(WIDTHS, {}), [cssVar]: Number(h.getAttribute('aria-valuenow')) });
    dispatchEvent(new Event('resize'));
  };
  h.dataset.tip = tip + ' (dubbelklik: standaard)';
  if (host !== panel) h.classList.add('at-' + cssVar.slice(2));
  edge === 'right' ? host.append(h) : host.prepend(h);
  let w = 0;
  h.onpointerdown = e => {
    if (e.button !== 0) return;
    w = 0; e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('drag');
    const r = panel.getBoundingClientRect();
    h.onpointermove = m => { w = Math.max(min, Math.min(max, edge === 'right' ? m.clientX - r.left : r.right - m.clientX)); apply(w); dispatchEvent(new Event('resize')) };
    h.onpointercancel = h.onpointerup = () => { h.onpointermove = null; h.classList.remove('drag'); if (w) { const s = load<Record<string, number>>(WIDTHS, {}); s[cssVar] = w; store(WIDTHS, s) } };
  };
  h.ondblclick = () => { apply(def); const s = load<Record<string, number>>(WIDTHS, {}); delete s[cssVar]; store(WIDTHS, s); dispatchEvent(new Event('resize')) };
}

// Fixed overlays use layout coordinates. The software keyboard can shrink
// and pan only the visual viewport, leaving innerHeight unchanged. Let the
// browser handle pinch zoom itself.
const viewport = window.visualViewport;
if (viewport) {
  const update = () => {
    const css = document.documentElement.style, zoom = Math.abs(viewport.scale - 1) > .01;
    const top = zoom ? 0 : viewport.offsetTop;
    const bottom = zoom ? 0 : Math.max(0, innerHeight - viewport.height - top);
    css.setProperty('--vv-top', top + 'px');
    css.setProperty('--vv-bottom', bottom + 'px');
  };
  viewport.addEventListener('resize', update);
  viewport.addEventListener('scroll', update);
  update();
}

/** Clamp fixed popovers on both axes, including when a keyboard opens. */
export function placePopup(el: HTMLElement, x: number, y: number) {
  el.style.left = `clamp(calc(var(--safe-l) + 6px), ${x}px, calc(100vw - var(--safe-r) - ${el.offsetWidth + 6}px))`;
  el.style.top = `clamp(calc(var(--safe-y) + 6px), ${y}px, calc(100dvh - var(--safe-end) - ${el.offsetHeight + 6}px))`;
}

/** Context menu (right click, or long press on touch). An item without run is a heading; '-' is a divider. */
export type CtxItem = '-' | { label: string; icon?: string; hint?: string; run?: () => void; on?: boolean; danger?: boolean; off?: boolean };
let ctxClose: (() => void) | null = null;
export function ctxMenu(x: number, y: number, items: CtxItem[]) {
  ctxClose?.(); tipHide();
  const m = document.createElement('div');
  m.className = 'pop ctx'; m.setAttribute('role', 'menu'); m.setAttribute('aria-label','Acties');
  m.innerHTML = items.map((it, i) => it === '-' ? '<hr>' : !it.run ? `<div class="ctxh">${esc(it.label)}</div>`
    : `<button role="menuitem" data-ci="${i}" class="${it.on ? 'on' : ''}${it.danger ? ' danger' : ''}"${it.off ? ' disabled' : ''}>${it.icon ? `<span class="ic" data-ic="${it.icon}"></span>` : '<span></span>'}<span>${esc(it.label)}${it.hint ? `<span class="small">${esc(it.hint)}</span>` : ''}</span></button>`).join('');
  document.body.append(m);
  for (const el of m.querySelectorAll<HTMLElement>('[data-ic]')) el.outerHTML = icon(el.dataset.ic!);
  placePopup(m, x, y);
  const back = document.activeElement as HTMLElement | null;
  const close = () => { m.remove(); document.removeEventListener('pointerdown', out, true); removeEventListener('blur', close); removeEventListener('resize', close); ctxClose = null };
  const out = (e: Event) => { if (!m.contains(e.target as Node)) close() };
  setTimeout(() => { document.addEventListener('pointerdown', out, true); addEventListener('blur', close); addEventListener('resize', close) });
  ctxClose = close;
  m.onclick = e => { const b = (e.target as HTMLElement).closest<HTMLElement>('[data-ci]'); if (!b) return; const it = items[+b.dataset.ci!] as Exclude<CtxItem, '-'>; close(); it.run?.() };
  m.oncontextmenu = e => e.preventDefault();
  const btns = () => [...m.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
  btns()[0]?.focus({ preventScroll: true } as any);
  m.onkeydown = e => {
    const b = btns(), i = b.indexOf(document.activeElement as HTMLButtonElement);
    if (e.key === 'Tab') { close(); back?.focus(); return }
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); b[e.key === 'Home' ? 0 : b.length - 1]?.focus() }
    if (e.key === 'Escape') { e.preventDefault(); close(); back?.focus() }
    if (e.key === 'ArrowDown') { e.preventDefault(); b[(i + 1) % b.length]?.focus() }
    if (e.key === 'ArrowUp') { e.preventDefault(); b[(i - 1 + b.length) % b.length]?.focus() }
  };
}
/** Hooks a context menu on root: build(target) returns items for what was clicked, or null for the browser's own menu.
 *  Touch: a long press (500 ms without moving) opens it too. */
export function onCtx(root: HTMLElement, build: (t: HTMLElement, e: { x: number; y: number }) => CtxItem[] | null) {
  root.addEventListener('contextmenu', e => {
    const t = e.target as HTMLElement;
    if (t.closest('input,textarea,select,[contenteditable]')) return;
    const items = build(t, { x: e.clientX, y: e.clientY });
    if (!items) return;
    e.preventDefault(); ctxMenu(e.clientX, e.clientY, items);
  });
  let lp = 0, sx = 0, sy = 0, fired = false;
  root.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'touch') return;
    if ((e.target as HTMLElement).closest('input,textarea,select,[contenteditable]')) return;
    sx = e.clientX; sy = e.clientY; fired = false;
    const t = e.target as HTMLElement;
    clearTimeout(lp);
    lp = window.setTimeout(() => { const items = build(t, { x: sx, y: sy }); if (items) { fired = true; tipHide(); navigator.vibrate?.(10); ctxMenu(sx, sy, items) } }, 500);
  });
  const cancel = (e: PointerEvent) => { if (e.type !== 'pointermove' || Math.hypot(e.clientX - sx, e.clientY - sy) > 8) clearTimeout(lp) };
  root.addEventListener('pointermove', cancel); root.addEventListener('pointerup', cancel); root.addEventListener('pointercancel', cancel);
  // The tap that ends a long press must not also click.
  root.addEventListener('click', e => { if (fired) { fired = false; e.preventDefault(); e.stopPropagation() } }, true);
}

/** Go to an in-app path (main.ts routes on popstate). */
export function nav(path: string) {
  if (here() !== path) history.pushState(null, '', path);
  dispatchEvent(new PopStateEvent('popstate'));
}

/** Two-click confirm on a button (no modal dialogs). */
export function arm(btn: HTMLElement, label: string, run: () => void) {
  if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = btn.dataset.label!; run(); return }
  btn.dataset.label = btn.textContent!; btn.dataset.armed = '1'; btn.textContent = label;
  setTimeout(() => { if (btn.dataset.armed) { delete btn.dataset.armed; btn.textContent = btn.dataset.label! } }, 4000);
}

export async function copy(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { return false }
}

// ---------- tooltips ----------
// Any element with data-tip explains itself on hover (short delay), on keyboard
// focus, and on touch by pressing a moment. One floating bubble for the app.
let tipEl: HTMLElement | null = null, tipFor: HTMLElement | null = null, tipT = 0;
function tipShow(el: HTMLElement) {
  const t = el.dataset.tip; if (!t) return;
  tipEl ||= Object.assign(document.createElement('div'), { id: 'tip', role: 'tooltip' });
  if (!tipEl.isConnected) document.body.append(tipEl);
  if (document.querySelector('.ctx') || !el.isConnected) return;
  if (!el.hasAttribute('aria-describedby')) el.setAttribute('aria-describedby', 'tip');
  tipEl.textContent = t; tipEl.hidden = false; tipFor = el;
  const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  const below = r.bottom + 8 + h < innerHeight;
  placePopup(tipEl, r.left + (r.width - w) / 2, below ? r.bottom + 8 : r.top - h - 8);
}
export function tipHide() { clearTimeout(tipT); if (tipEl) tipEl.hidden = true; if (tipFor?.getAttribute('aria-describedby') === 'tip') tipFor.removeAttribute('aria-describedby'); tipFor = null }
export function initTips() {
  const target = (e: Event) => (e.target as HTMLElement).closest?.<HTMLElement>('[data-tip]') ?? null;
  document.addEventListener('mouseover', e => {
    const el = target(e);
    if (el === tipFor) return;
    tipHide();
    if (el) tipT = window.setTimeout(() => tipShow(el), 450);
  });
  document.addEventListener('focusin', e => { const el = target(e); if (el && el.matches(':focus-visible')) tipShow(el) });
  document.addEventListener('focusout', tipHide);
  document.addEventListener('pointerdown', e => {
    tipHide();
    if ((e as PointerEvent).pointerType !== 'touch') return;
    const el = target(e); if (el) tipT = window.setTimeout(() => tipShow(el), 550);
  });
  document.addEventListener('pointerup', () => clearTimeout(tipT));
  document.addEventListener('pointercancel', tipHide);
  document.addEventListener('pointermove', e => { if (e.pointerType === 'touch') tipHide() });
  addEventListener('scroll', tipHide, true);
  addEventListener('keydown', e => { if (e.key === 'Escape') tipHide() });
}
