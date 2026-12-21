import { locale, t as uiText, uiAttribute, uiTable } from './i18n.ts';
// The growth line (groeilijn, docs/UX.md §4ak): every take of one song as a
// mark on a time line, so a member sees how the song grew from the first idea
// through the rehearsals to the gig and the studio, and finds "that good take
// from October" at a glance. Pure: layout and SVG strings only, no DOM.
//
//   shape   by origin: a night (repetitie, jam, soundcheck) a dot, a gig a
//           square, the studio a diamond, an idea or a home take a ring, a
//           lesson a dashed tick (only its owner ever gets one), an original
//           (referentie) an open star
//   size    by the band's rating (judge.ts): bigger is better rated
//   marks   the band's reference take a star above, a master a flag, new to
//           you an accent dot
//
// The layout keeps every mark on the day it was made; marks that would sit on
// top of each other step up and down in lanes, so each one stays tappable.

export type Origin = '' | 'repetitie' | 'optreden' | 'jam' | 'soundcheck' | 'studio' | 'idee' | 'thuis' | 'les' | 'referentie';
/** What each origin is called (Toevoegen's "Wat is het?", the takes and the growth line's labels). */
export const ORIGIN_NL: Record<string, string> = uiTable(() => ({
  repetitie: uiText('uiBand.repetitie'), optreden: uiText('firstsub.gig'), jam: 'Jam', soundcheck: uiText('chart.soundcheck'), studio: 'Studio',
  idee: uiText('copy.idea'), thuis: uiText('copy.homeTake'), les: uiText('copy.lesson'), referentie: uiText('copy.original'), '': uiText('firstcard.recording'),
}));
export type Shape = 'dot' | 'square' | 'diamond' | 'ring' | 'tick' | 'star';

/** One take on the line. key: anything unique ("recording:chapter"). */
export interface GTake {
  key: string; day: string; origin?: string; rating?: number;
  ref?: boolean; master?: boolean; fresh?: boolean;
}
export interface GDot { key: string; x: number; y: number; r: number; shape: Shape; ref: boolean; master: boolean; fresh: boolean; day: string }
export interface GLayout { dots: GDot[]; months: { x: number; label: string }[]; x0: number; x1: number; y: number; width: number; height: number; axis: number }
/** axis: pixels kept free at the bottom for the month labels (the marks stay above them). */
export interface GOpts { width: number; height: number; pad?: number; base?: number; step?: number; today?: string; axis?: number }

// The visible month labels and the search box share one vocabulary.
const monthNames = uiTable(() => {
  const language = locale();
  const names = (month: 'short' | 'long') => {
    const formatter = new Intl.DateTimeFormat(language, { month, timeZone: 'UTC' });
    return Array.from({length: 12}, (_, i) => formatter.format(Date.UTC(2026, i, 1)).replace(/\.$/, ''));
  };
  return { short: names('short'), full: names('long').map(name => name.toLocaleLowerCase(language)) };
});
const DAY = 864e5;
const t = (d: string) => Date.parse(d + 'T12:00:00Z');

export function shapeOf(origin?: string): Shape {
  switch (origin) {
    case 'optreden': return 'square';
    case 'studio': return 'diamond';
    case 'idee': case 'thuis': return 'ring';
    case 'les': return 'tick';
    case 'referentie': return 'star';
    default: return 'dot'; // repetitie, jam, soundcheck, and a take of unknown origin
  }
}

/**
 * The band's rating of a take as a size level 0..3 (judge.ts tallies): no
 * votes yet is 1, a majority against is 0, all "Goed" is 3.
 */
export function ratingLevel(t?: { good: number; ok: number; bad: number } | null): number {
  const n = t ? t.good + t.ok + t.bad : 0;
  if (!t || !n) return 1;
  if (t.bad > t.good + t.ok) return 0;
  return Math.max(0, Math.min(3, Math.round((3 * t.good + 1.5 * t.ok) / n)));
}

/** Lay the takes out on a line width × height. The time runs from the first take to the last (or today). */
export function layout(takes: GTake[], o: GOpts): GLayout {
  const axis = o.axis ?? 0, pad = o.pad ?? 10, base = o.base ?? 3, step = o.step ?? 1.4, y = (o.height - axis) / 2;
  const list = takes.filter(k => !Number.isNaN(t(k.day))).sort((a, b) => a.day.localeCompare(b.day) || a.key.localeCompare(b.key));
  let lo = list.length ? t(list[0].day) : t(o.today ?? '2000-01-01');
  let hi = list.length ? t(list[list.length - 1].day) : lo;
  if (o.today && !Number.isNaN(t(o.today)) && t(o.today) > hi) hi = t(o.today);
  if (hi - lo < 30 * DAY) { const mid = (hi + lo) / 2; lo = mid - 15 * DAY; hi = mid + 15 * DAY }
  const x0 = pad, x1 = Math.max(pad + 1, o.width - pad);
  const xOf = (ms: number) => x0 + (ms - lo) / (hi - lo) * (x1 - x0);
  const lanes = Math.max(0, Math.floor((y - base - 3 * step) / (base * 2)));
  const dots: GDot[] = [];
  for (const k of list) {
    const r = base + Math.max(0, Math.min(3, k.rating ?? 1)) * step;
    const x = xOf(t(k.day));
    // Step into the first lane (0, -1, +1, -2, …) where this mark clears the ones before it.
    let lane = 0;
    for (let i = 0; i <= lanes * 2; i++) {
      const cand = i === 0 ? 0 : (i % 2 ? -1 : 1) * Math.ceil(i / 2);
      const cy = y + cand * (base * 2 + step);
      if (!dots.some(d => Math.abs(d.x - x) < d.r + r + 1 && Math.abs(d.y - cy) < d.r + r)) { lane = cand; break }
      lane = 0;
    }
    dots.push({ key: k.key, x, y: y + lane * (base * 2 + step), r, shape: shapeOf(k.origin), ref: !!k.ref, master: !!k.master, fresh: !!k.fresh, day: k.day });
  }
  // A label at the first of each month in range; on a long range every other or every third.
  const months: GLayout['months'] = [];
  const first = new Date(lo), end = hi;
  let m = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 1, 12));
  const all: Date[] = [];
  while (m.getTime() <= end) { all.push(m); m = new Date(Date.UTC(m.getUTCFullYear(), m.getUTCMonth() + 1, 1, 12)) }
  // Steps that divide a year, so January (the year label) is always among them.
  const room = Math.max(1, Math.floor((x1 - x0) / 34)), need = Math.ceil(all.length / room);
  const every = [1, 2, 3, 4, 6, 12].find(n => n >= need) ?? 12 * Math.ceil(need / 12);
  all.forEach(d => {
    const mo = d.getUTCMonth();
    if (mo % Math.min(every, 12) || (every > 12 && d.getUTCFullYear() % (every / 12))) return;
    months.push({ x: xOf(d.getTime()), label: mo === 0 ? String(d.getUTCFullYear()) : monthNames.short[mo] });
  });
  // A short range crosses no month boundary: name its month at the start, so the line always says when.
  if (!months.length) { const s = new Date(lo + (hi - lo) / 2); months.push({ x: (x0 + x1) / 2, label: `${monthNames.short[s.getUTCMonth()]} ${s.getUTCFullYear()}` }) }
  return { dots, months, x0, x1, y, width: o.width, height: o.height, axis };
}

/** A search such as "zoutwater okt" or "oktober 2026": the words, and a month (1–12) and year when named. */
export function parseQuery(q: string): { text: string; month?: number; year?: number } {
  const out: { text: string; month?: number; year?: number } = { text: '' };
  const words: string[] = [];
  for (const w of q.toLocaleLowerCase(locale()).split(/\s+/).filter(Boolean)) {
    const token = w.replace(/\.$/, '');
    const i = monthNames.full.findIndex((month, i) => token.length >= 3 &&
      (month.startsWith(token) || token === monthNames.short[i].toLocaleLowerCase(locale())));
    if (out.month === undefined && i >= 0) { out.month = i + 1; continue }
    if (out.year === undefined && /^(19|20)\d\d$/.test(w)) { out.year = +w; continue }
    words.push(w);
  }
  out.text = words.join(' ');
  return out;
}

/** Whether a take's day falls in the month (and year) of a parsed search. */
export function inMonth(day: string, q: { month?: number; year?: number }): boolean {
  if (!q.month && !q.year) return false;
  const [y, m] = day.split('-').map(Number);
  return (!q.month || m === q.month) && (!q.year || y === q.year);
}

const r2 = (n: number) => Math.round(n * 10) / 10;
function shapeSvg(d: { x: number; y: number; r: number; shape: Shape }, col: string): string {
  const { x, y, r } = d;
  switch (d.shape) {
    case 'square': return `<rect x="${r2(x - r)}" y="${r2(y - r)}" width="${r2(2 * r)}" height="${r2(2 * r)}" rx="1.5" style="fill:${col}"/>`;
    case 'diamond': { const s = r * 1.3; return `<path d="M${r2(x)} ${r2(y - s)}L${r2(x + s)} ${r2(y)}L${r2(x)} ${r2(y + s)}L${r2(x - s)} ${r2(y)}Z" style="fill:${col}"/>` }
    case 'ring': return `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" stroke-width="2" style="fill:var(--bg);stroke:${col}"/>`;
    case 'tick': return `<path d="M${r2(x)} ${r2(y - r - 2)}V${r2(y + r + 2)}" stroke-width="2.5" stroke-dasharray="2 2" style="stroke:${col}"/>`;
    case 'star': return starPath(x, y, r + 1, `stroke-width="1.6" style="fill:var(--bg);stroke:${col}"`);
    default: return `<circle cx="${r2(x)}" cy="${r2(y)}" r="${r2(r)}" style="fill:${col}"/>`;
  }
}
function starPath(cx: number, cy: number, r: number, attrs: string) {
  const p: string[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? r * 0.45 : r;
    p.push(`${r2(cx + rr * Math.cos(a))} ${r2(cy + rr * Math.sin(a))}`);
  }
  return `<path d="M${p.join('L')}Z" ${attrs}/>`;
}

/**
 * The line as SVG. col: the song's colour; sel: the selected key (ringed);
 * hi: keys a search points at (ringed, dashed); big: month labels and room
 * for the markers. Each mark is a <g data-dot="key"> with a hit area of at
 * least 22 px across, so a finger finds it on a phone.
 */
export function growthSvg(l: GLayout, col: string, o: { sel?: string; hi?: Set<string>; big?: boolean; label?: (d: GDot) => string } = {}): string {
  const line = l.dots.length > 1 ? `<line x1="${r2(l.dots[0].x)}" y1="${r2(l.y)}" x2="${r2(l.dots[l.dots.length - 1].x)}" y2="${r2(l.y)}" stroke-opacity=".38" stroke-width="${o.big ? 4 : 3}" style="stroke:${col}"/>` : '';
  const marks = l.dots.map(d => {
    const ring = d.key === o.sel ? `<circle cx="${r2(d.x)}" cy="${r2(d.y)}" r="${r2(d.r + 5)}" fill="none" stroke-width="2" style="stroke:var(--ink)"/>`
      : o.hi?.has(d.key) ? `<circle cx="${r2(d.x)}" cy="${r2(d.y)}" r="${r2(d.r + 5)}" fill="none" stroke-width="2" stroke-dasharray="3 2" style="stroke:var(--acc)"/>` : '';
    const s = o.big ? 1.6 : 1;
    const ref = d.ref ? starPath(d.x, d.y - d.r - 6 * s, 4 * s, 'style="fill:var(--ink)" class="gl-ref"') : '';
    const master = d.master ? `<path class="gl-master" d="M${r2(d.x + d.r + 1)} ${r2(d.y)}V${r2(d.y - 11 * s)}h${r2(6 * s)}l-${r2(1.5 * s)} ${r2(2.5 * s)} ${r2(1.5 * s)} ${r2(2.5 * s)}h-${r2(6 * s)}" fill="none" stroke-width="1.6" style="stroke:var(--ink)"/>` : '';
    const fresh = d.fresh ? `<circle class="gl-new" cx="${r2(d.x + d.r)}" cy="${r2(d.y - d.r)}" r="${o.big ? 4 : 3}" style="fill:var(--acc)"/>` : '';
    const hit = `<circle cx="${r2(d.x)}" cy="${r2(d.y)}" r="${r2(Math.max(11, d.r + 4))}" fill="transparent"/>`;
    const lab = o.label ? `<title>${o.label(d)}</title>` : '';
    return `<g class="gl-dot gl-${d.shape}" data-dot="${d.key}" role="button" tabindex="-1"${o.label ? ` aria-label="${o.label(d)}"` : ''}>${lab}${hit}${ring}${shapeSvg(d, col)}${ref}${master}${fresh}</g>`;
  }).join('');
  // The time axis (J69): a tick on the line and a label under it at each month shown, so the line reads without hovering.
  // With room kept (axis), a calm baseline under the marks carries the ticks; without, the ticks sit on the line itself.
  const ya = l.axis ? l.height - l.axis + 1 : l.y + 4, fs = o.big ? 11 : 10;
  const base = l.axis ? `<line class="gl-base" x1="${r2(l.x0)}" y1="${r2(ya)}" x2="${r2(l.x1)}" y2="${r2(ya)}" style="stroke:var(--line)" stroke-width="1"/>` : '';
  const axis = o.big || l.axis ? base + l.months.map(m => `<line class="gl-tick" x1="${r2(m.x)}" y1="${r2(ya)}" x2="${r2(m.x)}" y2="${r2(ya + 3)}" style="stroke:var(--mut)" stroke-width="1"/><text class="gl-ax" x="${r2(m.x)}" y="${r2(ya + 3 + fs)}" font-size="${fs}" style="fill:var(--mut)" text-anchor="middle">${m.label}</text>`).join('') : '';
  return `<svg class="gl-svg" width="${l.width}" height="${l.height}" viewBox="0 0 ${l.width} ${l.height}" aria-hidden="${o.label ? 'false' : 'true'}"><line x1="${r2(l.x0)}" y1="${r2(l.y)}" x2="${r2(l.x1)}" y2="${r2(l.y)}" style="stroke:var(--line)" stroke-width="2"/>${line}${axis}${marks}</svg>`;
}

/** What a set of lines shows, for its legend: the shapes and markers present. */
export function legendOf(dots: GDot[]): { shapes: Set<Shape>; ref: boolean; master: boolean; fresh: boolean } {
  return { shapes: new Set(dots.map(d => d.shape)), ref: dots.some(d => d.ref), master: dots.some(d => d.master), fresh: dots.some(d => d.fresh) };
}
/**
 * A small legend, always in sight (J69: touch has no hover): what each shape and marker means. With
 * `only`, just what the lines on screen show; the size rule is always said.
 */
export function legendSvg(only?: ReturnType<typeof legendOf>): string {
  const one = (shape: Shape, label: string) => only && !only.shapes.has(shape) ? '' : `<span class="gl-lg-${shape}"><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">${shapeSvg({ x: 7, y: 7, r: 4.5, shape }, 'var(--mut)')}</svg>${label}</span>`;
  return `<p class="gl-legend small" aria-label="${uiAttribute('uiBand.legenda')}">${one('dot', uiText('uiBand.repetitieOfJam'))}${one('square', uiText('uiBand.optreden'))}${one('diamond', 'studio')}${one('ring', uiText('copy.ideaHome'))}${one('tick', uiText('uiBand.lesAlleenJij'))}${one('star', uiText('copy.original').toLocaleLowerCase(locale()))}
    ${!only || only.ref ? `<span><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">${starPath(7, 7, 5.5, 'style="fill:var(--ink)"')}</svg>${uiText('copy.reference')}</span>` : ''}
    ${!only || only.master ? '<span><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M4 13V2h7l-2 3 2 3H4" fill="none" stroke-width="1.6" style="stroke:var(--ink)"/></svg>master</span>' : ''}
    ${!only || only.fresh ? `<span><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" style="fill:var(--acc)"/></svg>${uiText('plays.new')}</span>` : ''}<span>${uiText('copy.ratingSize')}</span></p>`;
}

const COLS = ['#c2410c', '#7c3aed', '#0f766e', '#b45309', '#be185d', '#1d4ed8', '#4d7c0f', '#0e7490'];
// The same hues, light enough to stand out on the dark theme's background (≥ 3:1 for marks, AA for text).
const DARK = ['#fb923c', '#b69cff', '#2dd4bf', '#fbbf24', '#f472b6', '#8fb3ff', '#a3e635', '#22d3ee'];
/** A stable colour per song (the cover tint of the mock): from its id. Dark enough for white initials in both themes. */
export function songColour(id: number): string {
  return COLS[Math.abs(id) % COLS.length];
}
/** The song's colour for marks and lines on the page background: its own hue in light, a lighter one in dark. */
export function songInk(id: number): string {
  const i = Math.abs(id) % COLS.length;
  return `light-dark(${COLS[i]},${DARK[i]})`;
}
