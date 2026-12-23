// Als de band verhuist (V14, DESIGN §9f): one row in Ik → Instellingen →
// Jij in {band}. Your own private recordings, personal grip collecties and
// private pen in this band go along with a move to another server only when
// you switch it on here yourself; nobody else can. On the server that
// received a band, the same row says what the bundle holds for your place
// and when it arrives (once nobody can refuse your claim any more).

import { esc, api, toast } from './core.ts';
import { t, tn, fmtDate } from './i18n.ts';
import { row, toggle } from './settingsui.ts';

interface Held { recordings: number; grips: number; ink: number; from: number }
export interface CarryState { on: boolean; recordings: number; grips: number; ink: number; held?: Held }

let state: CarryState | null = null;

/** "2 eigen opnames, 1 grepenset, pen op 3 liedjes" (only the kinds there are). */
export function carryWhat(c: { recordings: number; grips: number; ink: number }): string {
  const parts: string[] = [];
  if (c.recordings) parts.push(tn('carry.rec', c.recordings));
  if (c.grips) parts.push(tn('carry.grips', c.grips));
  if (c.ink) parts.push(tn('carry.ink', c.ink));
  return parts.join(', ');
}

/** The row's hint: what is yours alone here, the rule, and what waits for your place. */
export function carryHint(c: CarryState): string {
  const what = carryWhat(c);
  // While a bundle's items wait for this place, "nothing of your own yet" would read as a contradiction.
  const lines = [what ? t('carry.mine', { what: esc(what) }) : c.held ? '' : t('carry.nothing'), t('carry.hint')].filter(Boolean);
  if (c.held) {
    const w = esc(carryWhat(c.held));
    lines.unshift(c.held.from ? t('carry.held', { what: w, when: esc(fmtDate(c.held.from, { weekday: 'short', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })) })
      : t('carry.heldNow', { what: w }));
  }
  return lines.join(' ');
}

/** The row (empty until loaded, and offline). */
export function carryRowHtml(): string {
  const c = state;
  if (!c) return '<div id="prCarry"></div>';
  return `<div id="prCarry">${row({ id: 'jij-carry', label: t('carry.row'), value: c.on ? t('carry.on') : t('carry.off'), hint: carryHint(c),
    words: t('carry.words'),
    action: toggle('prCarryOn', c.on, esc(t('carry.switch'))) })}</div>`;
}

/** Load this member's state; false when it could not be read. */
export async function loadCarry(): Promise<boolean> {
  const r = await api<CarryState>('GET', '/api/me/carry', undefined, true);
  state = r.ok ? r.j : null;
  return r.ok;
}

function redraw() {
  const el = document.getElementById('prCarry');
  if (el) el.outerHTML = carryRowHtml();
}

/** A change on the switch: the member's own choice, saved at once. */
export async function carryChange(el: HTMLInputElement): Promise<boolean> {
  if (el.id !== 'prCarryOn') return false;
  el.disabled = true;
  const r = await api<CarryState>('PUT', '/api/me/carry', { on: el.checked });
  if (r.ok) {
    state = r.j;
    toast(state.on ? t('carry.onToast') : t('carry.offToast'));
  } else {
    toast(t('carry.failed'), 5000, 'shake');
  }
  redraw();
  return true;
}
