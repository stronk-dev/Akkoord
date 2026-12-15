// Shared app plumbing: DOM helpers, API, storage, settings, toasts, inspector.

export const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
export const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
export const uid = () => Math.random().toString(36).slice(2, 10);

export interface Me { id: number; name: string; workspace: { id: number; name: string } }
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

export async function api<T = any>(method: string, path: string, body?: unknown): Promise<ApiRes<T>> {
  const mut = method !== 'GET';
  if (mut) busy(1);
  try {
    const r = await fetch(path, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json', 'X-Akkoord': '1' } : { 'X-Akkoord': '1' },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    let j: any = null;
    try { j = await r.json() } catch { /* empty */ }
    if (r.status === 401 && app.me) { app.me = null; emit('me') }
    return { ok: r.ok, status: r.status, j };
  } catch { return { ok: false, status: 0, j: null as T } }
  finally { if (mut) busy(-1) }
}

export const load = <T>(k: string, d: T): T => { try { const v = JSON.parse(localStorage.getItem(k) ?? 'null'); return v ?? d } catch { return d } };
export const store = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)) } catch { /* full */ } };

// ---------- settings: per device, applied everywhere ----------
export interface Settings {
  lefty: boolean;
  lab: 'g' | 'i' | 'n' | '-'; // dot labels: fingers, intervals, notes, none
  theme: 'auto' | 'light' | 'dark';
  printGrips: boolean; // grip diagrams at the top of printed sheets
  stageScale: number; // stage text size factor
}
const LS_SET = 'akkoord.settings';
function initialSettings(): Settings {
  const d: Settings = { lefty: false, lab: 'g', theme: 'auto', printGrips: true, stageScale: 1 };
  const old = load<any>('akkoordkaart.v1', null)?.view; // the original app's view settings
  if (old) { d.lefty = !!old.lefty; if (['g', 'i', 'n', '-'].includes(old.lab)) d.lab = old.lab }
  return { ...d, ...load<Partial<Settings>>(LS_SET, {}) };
}
export const settings: Settings = initialSettings();
export function setSetting<K extends keyof Settings>(k: K, v: Settings[K]) {
  settings[k] = v; store(LS_SET, settings); applyTheme(); emit('settings');
}
export function applyTheme() {
  if (settings.theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = settings.theme;
}
/** Options for dia() on screen. */
export const look = () => ({ lefty: settings.lefty, lab: settings.lab, ink: 'var(--ink)', bg: 'var(--bg)', acc: 'var(--acc)' });

// ---------- app state + events ----------
export const app: { me: Me | null } = { me: null };
type Ev = 'me' | 'settings' | 'route';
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
