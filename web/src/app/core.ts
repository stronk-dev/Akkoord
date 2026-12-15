// Shared app plumbing: DOM helpers, API, storage, settings, toasts, inspector.

import { useInstrument } from '../music/instrument.ts';

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const uid = () => Math.random().toString(36).slice(2, 10);

export interface Me { id: number; name: string; workspace: { id: number; name: string }; avatar?: number; roles?: string[] }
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

export async function api<T = any>(method: string, path: string, body?: unknown, quiet = false): Promise<ApiRes<T>> {
  const mut = !quiet && method !== 'GET';
  if (mut) busy(1);
  try {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-Akkoord': '1', 'X-Akkoord-Client': clientId } : { 'X-Akkoord': '1', 'X-Akkoord-Client': clientId },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j: any = null;
    try { j = await r.json() } catch { /* empty */ }
    if (r.status === 401 && app.me) { app.me = null; emit('me') }
    netHook(!r.headers.get('X-Akkoord-Offline'));
    return { ok: r.ok, status: r.status, j };
  } catch { netHook(false); return { ok: false, status: 0, j: null as T } }
  finally { if (mut) busy(-1) }
}

export const load = <T>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v ?? d } catch { return d } };
export const store = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* full */ } };

// ---------- settings: per device, applied everywhere ----------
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
const LS_SET = 'akkoord.settings';
function initialSettings(): Settings {
  const d: Settings = { instrument: 'guitar', lefty: false, lab: 'g', diaSize: 1, grips: 'top', textSize: 'normal', hideTabs: false, maxPages: 2, columns: 'auto',
    paper: 'a4', margin: 'normal', accidentals: 'auto', capoView: 'shapes', hNotation: false, chordColor: 'red', chordBold: true, theme: 'auto', stageScale: 1, stageLayout: 'auto' };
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
export const settings: Settings = initialSettings();
useInstrument(settings.instrument);
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  settings[k] = v; store(LS_SET, settings); applyTheme();
  if (k === 'instrument') useInstrument(settings.instrument);
  emit('settings');
}
const CHORD_COLORS = { red: '#e2462c', blue: '#1f45c7', ink: '#141210' };
export function applyTheme() {
  const r = document.documentElement;
  if (settings.theme === 'auto') delete r.dataset.theme; else r.dataset.theme = settings.theme;
  r.style.setProperty('--ak-chord', CHORD_COLORS[settings.chordColor] ?? CHORD_COLORS.red);
  r.style.setProperty('--ak-chord-w', settings.chordBold ? '700' : '400');
  r.style.setProperty('--dia-w', Math.round(86 * settings.diaSize) + 'px');
}
export const notation = () => ({ accidentals: settings.accidentals, h: settings.hNotation });
/** Options for dia() on screen. */
export const look = () => ({ lefty: settings.lefty, lab: settings.lab, ink: 'var(--ink)', bg: 'var(--bg)', acc: 'var(--acc)' });

// ---------- app state + events ----------
export const app: { me: Me | null } = { me: null };
/** me: logged in/out or renamed; profile: my avatar or roles changed. */
type Ev = 'me' | 'settings' | 'route' | 'profile';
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
let inspClose: (() => void) | null = null;
export function inspector(title: string, onClose?: () => void): HTMLElement {
  if (inspClose) { const f = inspClose; inspClose = null; f() }
  $('inspT').textContent = title;
  $('insp').hidden = false;
  document.body.classList.add('insp-open');
  inspClose = onClose ?? null;
  const b = $('inspB');
  b.scrollTop = 0;
  return b;
}
export function inspTitle(t: string) { $('inspT').textContent = t }
export function closeInspector() {
  $('insp').hidden = true;
  document.body.classList.remove('insp-open');
  $('inspB').replaceChildren();
  if (inspClose) { const f = inspClose; inspClose = null; f() }
}
export const inspectorOpen = () => !$('insp').hidden;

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
  tipEl.textContent = t; tipEl.hidden = false; tipFor = el;
  const r = el.getBoundingClientRect(), w = tipEl.offsetWidth, h = tipEl.offsetHeight;
  const below = r.bottom + 8 + h < innerHeight;
  tipEl.style.left = Math.max(6, Math.min(innerWidth - w - 6, r.left + r.width / 2 - w / 2)) + 'px';
  tipEl.style.top = (below ? r.bottom + 8 : Math.max(6, r.top - h - 8)) + 'px';
}
export function tipHide() { clearTimeout(tipT); if (tipEl) tipEl.hidden = true; tipFor = null }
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
  addEventListener('scroll', tipHide, true);
  addEventListener('keydown', e => { if (e.key === 'Escape') tipHide() });
}
