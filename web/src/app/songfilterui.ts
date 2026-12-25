// The repertoire filters on Liedjes (E87; UX §4 Liedjes, "Filters and
// labels"). One Filters button in the existing filter row opens a panel
// inside the list column (no overlay: on the desk the list updates behind
// it at every tap; on a phone Toon N liedjes folds it away). While a filter
// is on, one quiet line above the list names each with ×, and Wis filters.
// The choice is the person's, on this device, per band (localStorage).
// Pure logic: songfilter.ts.

import { isPhone } from './widths.ts';
import { esc, load, store, app } from './core.ts';
import { icon } from './icons.ts';
import { t as tr, tn } from './i18n.ts';
import { NONE, TEMPOS, LENS, TEMPO_EDGES, matches, activeCount, facets, toggle, cleanFilters, normTag, tagMatch, type Filters, type Filterable, type TempoBucket, type LenBucket } from './songfilter.ts';

const KEY = 'akkoord.songs.filters.';
const STYLE = `
#sFilter .sfbtn{display:inline-flex;align-items:center;gap:4px}#sFilter .sfbtn .small{font-weight:700}
#sfPanel{display:grid;gap:12px;border:1px solid var(--line);border-radius:14px;padding:12px 14px;background:var(--card);margin:4px 0 8px}
#sfPanel[hidden],#sfActive[hidden]{display:none}
#sfPanel .sfHead{display:flex;gap:8px;align-items:flex-start}#sfPanel .sfHead>div{flex:1;display:grid;gap:2px}
#sfPanel .sfHead b{font-size:15px}#sfPanel .sfHead .small{color:var(--mut)}
#sfPanel .sfHead .sfX{border-color:transparent;background:none;color:var(--mut);min-width:36px;min-height:36px;padding:0;justify-content:center}
#sfPanel fieldset{border:0;margin:0;padding:0;display:grid;gap:6px;min-width:0}
#sfPanel legend{font-size:12.5px;font-weight:700;color:var(--mut);padding:0;margin-bottom:6px;text-transform:none}
#sfPanel .sfChips{display:flex;flex-wrap:wrap;gap:6px}
#sfPanel .sfChips button{min-height:32px;padding:0 10px;font-size:13px;border-radius:999px;gap:4px}
#sfPanel .sfChips button .small{color:var(--mut);font-weight:400}
#sfPanel .sfChips button[aria-pressed=true]{background:color-mix(in srgb,var(--sup) 16%,var(--bg));border-color:var(--sup);color:var(--ink)}
#sfPanel .sfChips button[aria-pressed=true] .small{color:var(--ink)}
#sfPanel .sfRange{display:flex;gap:6px;align-items:center;font-size:13px;color:var(--mut);flex-wrap:wrap}
#sfPanel .sfRange input{width:72px;min-height:32px;padding:0 8px}
#sfPanel .sfMiss{margin:0;font-size:12px;color:var(--mut)}
#sfPanel .sfFoot{display:flex;gap:8px;flex-wrap:wrap;align-items:center;position:sticky;bottom:0;background:var(--card);padding:6px 0 8px;margin-bottom:-8px;box-shadow:0 -10px 12px -10px #0003}
#sfPanel .sfFoot .pri{flex:1 1 auto;justify-content:center}
#sfPanel .sfPlayed{display:none}
#sfPanel.sfPop{position:fixed;z-index:30;overflow:auto;overscroll-behavior:contain;margin:0;box-shadow:0 12px 32px #0003}
#sfActive{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:2px 0 6px;font-size:12.5px}
#sfActive [data-fx]{min-height:28px;padding:0 6px 0 10px;border-radius:999px;font-size:12.5px;gap:2px;background:color-mix(in srgb,var(--sup) 12%,var(--bg));border-color:color-mix(in srgb,var(--sup) 40%,var(--line))}
#sfActive [data-fx] .ic{width:14px;height:14px;color:var(--mut)}
#sfActive [data-fa=clear],#sList .sfEmpty [data-fa=clear]{border-color:transparent;background:none;text-decoration:underline;color:var(--ink);min-height:28px;padding:0 4px}
#sList .sfEmpty{display:grid;gap:6px;justify-items:start;padding:14px 12px;color:var(--mut)}
#sList .sl-tags{display:inline-flex;flex-wrap:wrap;gap:4px;margin-left:2px}
#sList .sl-tags span{font-size:11px;line-height:18px;padding:0 7px;border-radius:999px;color:var(--ink);background:color-mix(in srgb,var(--ink) 7%,transparent);border:1px solid color-mix(in srgb,var(--ink) 10%,transparent);white-space:nowrap}
@media(max-width:700px){
  #sfPanel{padding:12px}
  #sfPanel .sfChips button{min-height:40px;padding:0 12px;font-size:14px}
  #sfPanel .sfRange input{min-height:40px}
  #sfPanel .sfPlayed{display:grid}
  #sfPanel .sfFoot .pri{min-height:44px}
  #sfActive [data-fx]{min-height:36px}
}
@media (pointer:coarse){#sfPanel .sfFoot .pri{min-height:44px}} /* COH-12: the same targets for a finger at any width */`;

let f: Filters = NONE;
let ws = 0;
let open = false;
let o: { redraw: () => void; played: () => string; manage: () => void } | null = null;

const keyFor = () => KEY + ws;
function sync() {
  const now = app.me?.workspace.id ?? 0;
  if (now !== ws) { ws = now; f = cleanFilters(load<unknown>(keyFor(), null)); open = false }
}
function save() { store(keyFor(), f); o?.redraw() }

/** The person's filters for this band (read from the device). */
export function filters(): Filters { sync(); return f }
/** Whether a song passes the filters. */
export const passes = (s: Filterable) => matches(s, filters());

/** The Filters button for #sFilter: the sliders and the number of filters on. */
export function filterButton(): string {
  sync();
  const n = activeCount(f);
  return `<button class="sm sfbtn${n ? ' on' : ''}" data-ff aria-controls="sfPanel" aria-expanded="${open}" aria-description="${esc(tr('songfilter.buttonTip'))}">${icon('sliders')}<span>${tr('songfilter.button')}</span>${n ? ` <span class="small">${n}</span>` : ''}</button>`;
}

function chip(attr: string, v: string, label: string, on: boolean, extra = '', tip = '') {
  return `<button type="button" ${attr}="${esc(v)}" aria-pressed="${on}"${tip ? ` data-tip="${esc(tip)}"` : ''}>${label}${extra ? ` <span class="small">${extra}</span>` : ''}</button>`;
}
const TEMPO_TXT: Record<TempoBucket, () => [string, string]> = {
  slow: () => [tr('songfilter.slow'), `&lt; ${TEMPO_EDGES[0]}`],
  mid: () => [tr('songfilter.mid'), `${TEMPO_EDGES[0]}–${TEMPO_EDGES[1] - 1}`],
  fast: () => [tr('songfilter.fast'), `${TEMPO_EDGES[1]}+`],
};
const LEN_TXT: Record<LenBucket, () => [string, string]> = {
  short: () => [tr('songfilter.short'), tr('songfilter.shortTip')],
  mid: () => [tr('songfilter.midLen'), tr('songfilter.midLenTip')],
  long: () => [tr('songfilter.long'), tr('songfilter.longTip')],
};
function rangeText(b: [number, number]) {
  return b[0] && b[1] ? tr('songfilter.range', { min: b[0], max: b[1] }) : b[0] ? tr('songfilter.rangeFrom', { min: b[0] }) : tr('songfilter.rangeTo', { max: b[1] });
}

/** Mount the panel and the active line next to #sFilter, once. */
export function mountFilters(opts: { redraw: () => void; played: () => string; manage: () => void }) {
  o = opts;
  if (document.getElementById('sfPanel')) return;
  if (!document.getElementById('sfCss')) document.head.append(Object.assign(document.createElement('style'), { id: 'sfCss', textContent: STYLE }));
  const row = document.getElementById('sFilter')!;
  const panel = Object.assign(document.createElement('div'), { id: 'sfPanel', hidden: true });
  panel.setAttribute('role', 'region');
  const active = Object.assign(document.createElement('div'), { id: 'sfActive', hidden: true });
  row.after(active, panel);
  // The skeleton: the range inputs are made once, so typing in them survives every redraw.
  panel.innerHTML = `<div class="sfHead"><div><b id="sfTitle">${tr('songfilter.title')}</b><span class="small">${tr('songfilter.lead')}</span></div><button type="button" class="sm sfX" data-fa="close" aria-label="${esc(tr('common.close'))}">${icon('x')}</button></div>
    <fieldset><legend>${tr('songfilter.key')}</legend><div class="sfChips" id="sfKeys"></div><p class="sfMiss" id="sfKeyMiss" hidden></p></fieldset>
    <fieldset><legend>${tr('songfilter.tempo')}</legend><div class="sfChips" id="sfTempo"></div>
      <div class="sfRange"><span>${tr('songfilter.from')}</span><input id="sfBpmMin" type="number" inputmode="numeric" min="0" max="300" aria-label="${esc(tr('songfilter.bpmMin'))}"><span>${tr('songfilter.to')}</span><input id="sfBpmMax" type="number" inputmode="numeric" min="0" max="300" aria-label="${esc(tr('songfilter.bpmMax'))}"><span>bpm</span></div>
      <p class="sfMiss" id="sfTempoMiss" hidden></p></fieldset>
    <fieldset><legend>${tr('songfilter.length')}</legend><div class="sfChips" id="sfLen"></div><p class="sfMiss" id="sfLenMiss" hidden></p></fieldset>
    <fieldset><legend>${tr('songfilter.labels')}</legend><div class="sfChips" id="sfTags"></div></fieldset>
    <fieldset class="sfPlayed"><legend>${tr('songfilter.played')}</legend><div class="sfChips" id="sfPlayed"></div></fieldset>
    <div class="sfFoot"><button type="button" class="pri" data-fa="show"></button><button type="button" class="sm" data-fa="clear">${tr('songfilter.clear')}</button></div>`;
  panel.setAttribute('aria-labelledby', 'sfTitle');
  const bpm = () => {
    const v = (id: string) => Math.min(Math.max(Math.round(Number((document.getElementById(id) as HTMLInputElement).value) || 0), 0), 300);
    const b: [number, number] = [v('sfBpmMin'), v('sfBpmMax')];
    f = { ...f, bpm: b[0] || b[1] ? b : null }; save();
  };
  panel.addEventListener('keydown', e => { if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); setOpen(false) } });
  panel.addEventListener('input', e => { if ((e.target as HTMLElement).matches('#sfBpmMin,#sfBpmMax')) bpm() });
  panel.addEventListener('click', e => {
    const t = e.target as HTMLElement, b = t.closest<HTMLElement>('button');
    if (!b) return;
    const d = b.dataset;
    const again = (sel: string) => requestAnimationFrame(() => panel.querySelector<HTMLElement>(sel)?.focus({ preventScroll: true }));
    if (d.fk) { f = { ...f, keys: toggle(f.keys, d.fk) }; save(); again(`[data-fk="${CSS.escape(d.fk)}"]`) }
    else if (d.ft) { f = { ...f, tempo: toggle(f.tempo, d.ft as TempoBucket) }; save(); again(`[data-ft="${d.ft}"]`) }
    else if (d.fl) { f = { ...f, len: toggle(f.len, d.fl as LenBucket) }; save(); again(`[data-fl="${d.fl}"]`) }
    else if (d.fg) { const g = d.fg; f = { ...f, tags: f.tags.some(x => tagMatch(x, g)) ? f.tags.filter(x => !tagMatch(x, g)) : [...f.tags, g] }; save(); again(`[data-fg="${CSS.escape(g)}"]`) }
    else if (d.fa === 'show' || d.fa === 'close') setOpen(false);
    else if (d.fa === 'clear') clearAll();
    else if (d.fa === 'manage') o?.manage();
  });
  active.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('button');
    if (!b) return;
    if (b.dataset.fa === 'clear') { clearAll(); return }
    const x = b.dataset.fx;
    if (!x) return;
    const [kind, v] = [x.slice(0, 1), x.slice(2)];
    if (kind === 'k') f = { ...f, keys: f.keys.filter(k => k !== v) };
    else if (kind === 't') f = { ...f, tempo: f.tempo.filter(k => k !== v) };
    else if (kind === 'l') f = { ...f, len: f.len.filter(k => k !== v) };
    else if (kind === 'g') f = { ...f, tags: f.tags.filter(k => !tagMatch(k, v)) };
    else if (kind === 'r') f = { ...f, bpm: null };
    save();
  });
}
let clearExtra: () => void = () => {};
/** Wis filters also clears the played and sources filter of the row (songs.ts). */
export function onClear(fn: () => void) { clearExtra = fn }
function clearAll() { f = NONE; clearExtra(); save() }
/** Wis filters: every filter of the panel off (also from the empty list). */
export const clearFilters = () => clearAll();

export function toggleOpen() { setOpen(!open) }
export function closeFilters() { if (open) setOpen(false) }
/** On the desk the list column is narrow and a song is usually open beside it: the panel floats to the
 *  right of the column, over the song, so the list stays in view and follows every tap. Without room
 *  (a phone, or a list as wide as the window) it sits inline in the column. */
function place(p: HTMLElement) {
  const btn = document.querySelector<HTMLElement>('#sFilter [data-ff]'), col = document.getElementById('sFilter')?.parentElement;
  const room = col ? innerWidth - col.getBoundingClientRect().right : 0;
  const pop = open && !isPhone() && !!btn && room >= 336;
  p.classList.toggle('sfPop', pop);
  if (!pop) { p.style.cssText = ''; return }
  const c = col!.getBoundingClientRect(), b = btn!.getBoundingClientRect();
  const top = Math.max(8, Math.min(b.top, innerHeight - 320)), w = Math.min(380, room - 24);
  p.style.cssText = `left:${Math.round(c.right + 12)}px;top:${Math.round(top)}px;width:${Math.round(w)}px;max-height:${Math.round(innerHeight - top - 12)}px`;
}
addEventListener('resize', () => { const p = document.getElementById('sfPanel'); if (p && open) place(p) });
function setOpen(v: boolean) {
  open = v;
  const p = document.getElementById('sfPanel');
  if (!p) return;
  p.hidden = !v;
  o?.redraw();
  place(p);
  if (v) requestAnimationFrame(() => p.querySelector<HTMLElement>('button[aria-pressed], [data-fa=show]')?.focus({ preventScroll: true }));
  else document.querySelector<HTMLElement>('#sFilter [data-ff]')?.focus({ preventScroll: true });
}

/** Draw the panel (when open) and the active line. base: the songs the facets count (in play);
 *  shown: how many the list shows now. */
export function drawFilters(base: readonly Filterable[], shown: number) {
  sync();
  const panel = document.getElementById('sfPanel'), active = document.getElementById('sfActive');
  if (!panel || !active) return;
  panel.hidden = !open;
  place(panel);
  const n = activeCount(f);
  // The active line: each filter with ×, then Wis filters.
  const parts: string[] = [
    ...f.keys.map(k => [`k:${k}`, esc(k)]),
    ...f.tempo.map(t => [`t:${t}`, TEMPO_TXT[t]()[0]]),
    ...(f.bpm ? [['r:', rangeText(f.bpm)]] : []),
    ...f.len.map(l => [`l:${l}`, LEN_TXT[l]()[0]]),
    ...f.tags.map(g => [`g:${g}`, esc(g)]),
  ].map(([x, label]) => `<button type="button" class="sm" data-fx="${esc(x)}" aria-label="${esc(tr('songfilter.remove', { what: label.replace(/<[^>]+>/g, '') }))}">${label}${icon('x')}</button>`);
  active.hidden = !n;
  active.setAttribute('aria-label', tr('songfilter.activeLabel'));
  active.innerHTML = n ? parts.join('') + `<button type="button" class="sm" data-fa="clear">${tr('songfilter.clear')}</button>` : '';
  if (!open) return;
  const fx = facets(base);
  const miss = (id: string, on: boolean, k: number, text: (n: number) => string) => {
    const el = document.getElementById(id)!;
    el.hidden = !on || !k;
    el.textContent = on && k ? text(k) : '';
  };
  document.getElementById('sfKeys')!.innerHTML = fx.keys.map(([k, c]) => chip('data-fk', k, esc(k), f.keys.includes(k), String(c))).join('');
  miss('sfKeyMiss', f.keys.length > 0, fx.noKey, k => tn('songfilter.noKey', k));
  document.getElementById('sfTempo')!.innerHTML = TEMPOS.map(t => { const [l, x] = TEMPO_TXT[t](); return chip('data-ft', t, l, f.tempo.includes(t), x) }).join('');
  for (const [id, i] of [['sfBpmMin', 0], ['sfBpmMax', 1]] as const) {
    const el = document.getElementById(id) as HTMLInputElement;
    if (document.activeElement !== el) el.value = f.bpm?.[i] ? String(f.bpm[i]) : '';
  }
  miss('sfTempoMiss', f.tempo.length > 0 || !!f.bpm, fx.noTempo, k => tn('songfilter.noTempo', k));
  document.getElementById('sfLen')!.innerHTML = LENS.map(l => { const [t, tip] = LEN_TXT[l](); return chip('data-fl', l, t, f.len.includes(l), '', tip) }).join('');
  miss('sfLenMiss', f.len.length > 0, fx.noLen, k => tn('songfilter.noLen', k));
  document.getElementById('sfTags')!.innerHTML = (fx.tags.length
    ? fx.tags.map(([g, c]) => chip('data-fg', g, esc(g), f.tags.some(x => tagMatch(x, g)), String(c))).join('')
    : `<span class="small">${tr('songfilter.noLabels')}</span>`) + `<button type="button" class="sm" data-fa="manage">${icon('pencil')} ${tr('songfilter.manage')}</button>`;
  document.getElementById('sfPlayed')!.innerHTML = o?.played() ?? '';
  const show = panel.querySelector<HTMLElement>('[data-fa=show]')!;
  show.textContent = tn('songfilter.show', shown);
  panel.querySelector<HTMLElement>('.sfFoot [data-fa=clear]')!.hidden = !n;
}

/** The empty list under filters: says why, with Wis filters. */
export function emptyFiltered(): string {
  return `<li class="sfEmpty"><span>${tr('songfilter.empty')}</span><button type="button" class="sm" data-fa="clear">${tr('songfilter.clear')}</button></li>`;
}
export const anyFilter = () => activeCount(filters()) > 0;
/** Clean a typed label for search: does a song's label contain the query? */
export const labelHit = (tags: readonly string[] | undefined, q: string) => !!q && (tags ?? []).some(t => normTag(t).toLowerCase().includes(q));
