import { t as uiText, uiAttribute } from './i18n.ts';
// The avondstrook (K27 step 2, UX §4aq): an evening as a strip. Each song is
// a coloured block with its name, talk is hatched ("praten 6 min"), a second
// recording of the same evening is a second lane, MARK presses are ticks,
// comments dots and photos pins. Horizontal on a wide screen; on a phone it
// runs top to bottom like the Spoor (blocks at least 44 px, long talk
// squeezed to a wavy line). Pure: layout and markup only, no DOM, no fetch.
// The data is GET /api/recordings/strook?night=… (a lane the viewer may not
// open has no id and holds only the band's published takes).

export interface StrookSeg { start: number; end: number; kind: 'song' | 'talk'; song?: number; title?: string; take?: number; chapter?: string }
export interface StrookLane {
  id?: number; label: string; duration: number; clock?: number;
  segs: StrookSeg[]; marks?: number[]; comments?: { at: number; take?: number }[]; photos?: { at: number; id: number }[];
}
export interface Strook { night: string; lanes: StrookLane[] }

export type Orient = 'h' | 'v';
export interface StrookOpts {
  orient: Orient;
  /** h: the strip's width in px. */
  width?: number;
  /** v: px per second before the minimum and the squeeze (default 0.5: a song of 4 min is 120 px). */
  pps?: number;
  /** v: a song block is at least this tall (default 44, a thumb). */
  minBlock?: number;
  /** v: talk (or nothing) longer than this many seconds is squeezed (default 120). */
  talkCap?: number;
  /** v: the height of a squeezed stretch (default 22). */
  squeeze?: number;
}
export interface StrookItem { lane: number; a: number; b: number; seg: StrookSeg; long: boolean; squeezed: boolean }
export interface StrookTick { lane: number; kind: 'mark' | 'comment' | 'photo'; at: number; id?: number }
export interface StrookTime { at: number; label: string }
export interface StrookLayout { orient: Orient; length: number; lanes: number; items: StrookItem[]; ticks: StrookTick[]; times: StrookTime[]; offsets: number[]; px: (t: number) => number }

/** The lanes on one time axis: by their clocks when every lane has one, else all from 0. */
export function offsets(lanes: StrookLane[]): number[] {
  if (!lanes.length || lanes.some(l => l.clock === undefined)) return lanes.map(() => 0);
  const c0 = Math.min(...lanes.map(l => l.clock!));
  return lanes.map(l => l.clock! - c0);
}

/** "19:30" for seconds since midnight, "1:05" (hours) for elapsed seconds without a clock. */
export function clockLabel(s: number, clock: boolean): string {
  const t = Math.max(0, Math.round(s));
  const h = Math.floor(t / 3600) % (clock ? 24 : 1000), m = Math.floor(t % 3600 / 60);
  return clock ? `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}` : `${h}:${String(m).padStart(2, '0')}`;
}

/** Where everything goes. h: linear over width; v: piecewise, songs at least minBlock, long talk squeezed. */
export function strookLayout(lanes: StrookLane[], o: StrookOpts): StrookLayout {
  const off = offsets(lanes);
  const span = Math.max(1, ...lanes.map((l, i) => off[i] + Math.max(l.duration, ...l.segs.map(s => s.end))));
  let px: (t: number) => number, length: number;
  if (o.orient === 'h') {
    const w = Math.max(60, o.width ?? 600);
    px = t => Math.max(0, Math.min(w, t / span * w));
    length = w;
  } else {
    const pps = o.pps ?? 0.5, min = o.minBlock ?? 44, cap = o.talkCap ?? 120, sq = o.squeeze ?? 22;
    // Breakpoints on the common axis: every segment edge of every lane.
    const songs = lanes.flatMap((l, i) => l.segs.filter(s => s.kind === 'song').map(s => [off[i] + s.start, off[i] + s.end] as [number, number]));
    const cuts = [...new Set([0, span, ...lanes.flatMap((l, i) => l.segs.flatMap(s => [off[i] + s.start, off[i] + s.end]))])]
      .filter(t => t >= 0 && t <= span).sort((a, b) => a - b);
    const size: number[] = [];
    for (let k = 0; k + 1 < cuts.length; k++) {
      const a = cuts[k], b = cuts[k + 1], d = b - a;
      const music = songs.some(([s, e]) => s < b && e > a);
      size.push(!music && d > cap ? sq : d * pps);
    }
    // A song shorter than min px grows: its intervals scale up together.
    for (const [s, e] of songs) {
      const idx: number[] = [];
      for (let k = 0; k + 1 < cuts.length; k++) if (cuts[k] >= s && cuts[k + 1] <= e) idx.push(k);
      const have = idx.reduce((n, k) => n + size[k], 0);
      if (have > 0 && have < min) for (const k of idx) size[k] *= min / have;
    }
    const at: number[] = [0];
    for (const v of size) at.push(at[at.length - 1] + v);
    length = Math.max(min, at[at.length - 1]);
    px = t => {
      if (t <= 0) return 0;
      if (t >= span) return at[at.length - 1];
      let k = 0;
      while (k + 1 < cuts.length - 1 && cuts[k + 1] <= t) k++;
      const a = cuts[k], b = cuts[k + 1];
      return at[k] + (b > a ? (t - a) / (b - a) * size[k] : 0);
    };
  }
  const items: StrookItem[] = [], ticks: StrookTick[] = [];
  lanes.forEach((l, i) => {
    for (const s of l.segs) {
      const a = px(off[i] + s.start), b = px(off[i] + s.end);
      items.push({ lane: i, a, b, seg: s, long: s.end - s.start >= 120, squeezed: o.orient === 'v' && s.kind === 'talk' && s.end - s.start > (o.talkCap ?? 120) });
    }
    for (const t of l.marks ?? []) ticks.push({ lane: i, kind: 'mark', at: px(off[i] + t) });
    for (const c of l.comments ?? []) ticks.push({ lane: i, kind: 'comment', at: px(off[i] + c.at) });
    for (const p of l.photos ?? []) ticks.push({ lane: i, kind: 'photo', at: px(off[i] + p.at), id: p.id });
  });
  // Time labels: every 15, 30 or 60 minutes, so they never crowd (at least 56 px apart on a strip).
  const clock = lanes.length > 0 && lanes.every(l => l.clock !== undefined);
  const base = clock ? Math.min(...lanes.map(l => l.clock!)) : 0;
  const times: StrookTime[] = [];
  const step = [900, 1800, 3600, 7200].find(st => o.orient === 'v' || px(st) - px(0) >= 56 || st === 7200)!;
  for (let t = Math.ceil(base / step) * step; t - base <= span; t += step) {
    const p = px(t - base);
    if (!times.length || p - times[times.length - 1].at >= (o.orient === 'v' ? 18 : 40)) times.push({ at: p, label: clockLabel(t, clock) });
  }
  return { orient: o.orient, length, lanes: lanes.length, items, ticks, times, offsets: off, px };
}

const escH = (s: string) => s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const mins = (s: number) => Math.max(1, Math.round(s / 60));

/** What a tap on a block plays: its take, else the lane's own recording at the block's start. */
export function playKey(l: StrookLane, s: StrookSeg): string {
  return s.take ? `take:${s.take}` : l.id ? `rec:${l.id}:${Math.round(s.start * 10) / 10}` : '';
}

export interface StrookRender {
  colour: (song: number | undefined) => string;
  /** A section chip per take (the song's sections when it is aligned): shown next to the block on a phone. */
  sections?: (seg: StrookSeg, lane: StrookLane) => { name: string; at: number }[];
  /** The playing block (a playKey). */
  on?: string;
  /** A lane's width across the strip when it runs vertically (default 64 px). */
  lane?: number;
}

/** The strip's markup: buttons for blocks with something to play, plain spans for the rest. */
export function strookHtml(st: Strook, l: StrookLayout, r: StrookRender): string {
  const v = l.orient === 'v', lane = v ? Math.round(r.lane ?? 64) : 30, gap = 6;
  const pos = (a: number, b: number, i: number) => v
    ? `top:${a.toFixed(1)}px;height:${Math.max(2, b - a).toFixed(1)}px;left:${(i * (lane + gap)).toFixed(0)}px;width:${lane}px`
    : `left:${a.toFixed(1)}px;width:${Math.max(2, b - a).toFixed(1)}px;top:${(i * (lane + gap)).toFixed(0)}px;height:${lane}px`;
  const blocks = l.items.map(it => {
    const s = it.seg, ln = st.lanes[it.lane];
    if (s.kind === 'talk') {
      const txt = it.long ? `praten ${mins(s.end - s.start)} min` : '';
      return `<span class="sk-talk${it.squeezed ? ' sq' : ''}" style="${pos(it.a, it.b, it.lane)}" title="${escH(`Praten · ${mins(s.end - s.start)} min`)}">${txt && (v ? it.b - it.a >= 18 : it.b - it.a >= 70) ? `<i>${txt}</i>` : ''}</span>`;
    }
    const key = playKey(ln, s), name = s.title || uiText('uiLiedjes.nummer');
    const style = `${pos(it.a, it.b, it.lane)};--sk:${r.colour(s.song)}`;
    // Section chips: by the block on a phone; on a wide strip inside it, when it has the room.
    const chips = key && r.sections && (v || it.b - it.a >= 110) ? r.sections(s, ln) : [];
    const inner = `<b>${escH(name)}</b>${chips.length ? `<span class="sk-chips">${chips.slice(0, 4).map(c => `<span class="sk-chip" data-strook-play="${escH(`${key}@${c.at}`)}">${escH(c.name)}</span>`).join('')}</span>` : ''}`;
    return key
      ? `<button type="button" class="sk-b${r.on === key ? ' sk-on" aria-current="true' : ''}" data-strook-play="${escH(key)}" style="${style}" aria-label="${escH(`${name} afspelen`)}">${inner}</button>`
      : `<span class="sk-b off" style="${style}">${inner}</span>`;
  }).join('');
  const ticks = l.ticks.map(t => {
    const p = v ? `top:${t.at.toFixed(1)}px;left:${(t.lane * (lane + gap) + (t.kind === 'mark' ? -4 : lane - 6)).toFixed(0)}px`
      : `left:${t.at.toFixed(1)}px;top:${(t.lane * (lane + gap) + (t.kind === 'mark' ? -5 : lane - 4)).toFixed(0)}px`;
    const label = t.kind === 'mark' ? 'Markering' : t.kind === 'comment' ? 'Reactie' : uiText('set.photo');
    return `<i class="sk-t sk-${t.kind}" style="${p}" title="${label}"${t.id ? ` data-photo="${t.id}"` : ''}></i>`;
  }).join('');
  const times = l.times.map(t => `<span class="sk-time" style="${v ? `top:${t.at.toFixed(1)}px` : `left:${t.at.toFixed(1)}px`}">${t.label}</span>`).join('');
  const across = l.lanes * lane + (l.lanes - 1) * gap;
  const size = v ? `height:${Math.ceil(l.length)}px;width:${across}px` : `width:${Math.ceil(l.length)}px;height:${across}px`;
  const labels = st.lanes.length > 1 ? `<div class="sk-lanes small">${st.lanes.map((x, i) => `<span data-lane="${i}">${escH(x.label)}</span>`).join('')}</div>` : '';
  return `<div class="sk ${v ? 'sk-v' : 'sk-h'}" role="group" aria-label="${uiAttribute('uiOpnames.deAvondAlsStrook')}">${labels}<div class="sk-body"><div class="sk-axis" style="${v ? `height:${Math.ceil(l.length)}px` : `width:${Math.ceil(l.length)}px`}">${times}</div><div class="sk-lanes-in" style="${size}">${blocks}${ticks}<i class="sk-head" hidden></i></div></div></div>`;
}

/** A small strip for a list row (Momenten): the night's takes in order, by length, coloured by song. */
export function miniStrook(takes: { song?: number; duration: number; title?: string }[], colour: (song: number | undefined) => string, width = 140): string {
  const total = takes.reduce((n, t) => n + Math.max(1, t.duration), 0);
  if (!takes.length || !total) return '';
  let x = 0;
  const gap = takes.length > 1 ? 1 : 0;
  const rects = takes.map(t => {
    const w = Math.max(2, Math.max(1, t.duration) / total * (width - gap * (takes.length - 1)));
    const r = `<rect x="${x.toFixed(1)}" y="0" width="${w.toFixed(1)}" height="10" rx="2" fill="${colour(t.song)}"><title>${escH(t.title || uiText('uiLiedjes.nummer'))}</title></rect>`;
    x += w + gap;
    return r;
  }).join('');
  return `<svg class="sk-mini" viewBox="0 0 ${width} 10" width="${width}" height="10" aria-hidden="true">${rects}</svg>`;
}

export const STROOK_CSS = `
.sk{display:grid;gap:4px;min-width:0}
.sk-lanes{display:flex;gap:12px;color:var(--mut)}
.sk-body{display:flex;gap:6px;overflow-x:auto;overflow-y:hidden;padding:8px 2px 4px;-webkit-overflow-scrolling:touch}
.sk-h .sk-body{flex-direction:column-reverse}
.sk-axis{position:relative;flex:none;color:var(--mut);font-size:11px;font-variant-numeric:tabular-nums}
.sk-h .sk-axis{height:14px}.sk-v .sk-axis{width:38px}
.sk-time{position:absolute;white-space:nowrap}.sk-h .sk-time{transform:translateX(-50%)}.sk-h .sk-time:first-child{transform:none}.sk-v .sk-time{transform:translateY(-50%);right:2px}
.sk-lanes-in{position:relative;flex:none}
.sk-b{position:absolute;display:flex;align-items:center;gap:4px;padding:0 6px;border:0;border-radius:6px;background:var(--sk,#888);color:#fff;font:inherit;font-size:12px;overflow:hidden;cursor:pointer;min-width:0;min-height:0;box-shadow:inset 0 0 0 1px rgba(0,0,0,.08)}
.sk-b b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;text-shadow:0 1px 1px rgba(0,0,0,.25)}
.sk-v .sk-b{flex-direction:column;align-items:flex-start;justify-content:center;padding:4px 8px}
.sk-b:not(.off):hover{filter:brightness(1.12);box-shadow:0 0 0 2px var(--card,#fff),0 0 0 3px var(--sk,#888)}
.sk-b.off{cursor:default;opacity:.55}
.sk-b.sk-on{outline:2px solid var(--ink);outline-offset:1px}
.sk-b:focus-visible{outline:2px solid var(--acc,var(--ink));outline-offset:2px}
.sk-chips{display:flex;flex-wrap:wrap;gap:3px}.sk-h .sk-chips{flex-wrap:nowrap;overflow:hidden;margin-left:6px;min-width:0}
.sk-chip{padding:0 5px;border-radius:8px;background:rgba(255,255,255,.85);color:#222;font-size:11px;line-height:16px;cursor:pointer}
.sk-talk{position:absolute;border-radius:6px;background:repeating-linear-gradient(135deg,var(--line) 0 4px,transparent 4px 8px);color:var(--mut);font-size:11px;display:flex;align-items:center;justify-content:center;overflow:hidden}
.sk-talk i{font-style:normal;white-space:nowrap;background:var(--bg);padding:0 4px;border-radius:4px}
.sk-v .sk-talk.sq{background:none}
.sk-v .sk-talk.sq::before{content:"";position:absolute;inset:0 calc(50% - 6px);background:radial-gradient(circle at 6px 0,transparent 4px,var(--mut) 4px 5px,transparent 5px) 0 0/12px 8px repeat-y;opacity:.6}
.sk-t{position:absolute;pointer-events:none}
.sk-mark{width:2px;height:40px;background:var(--ink);opacity:.6}.sk-v .sk-mark{width:10px;height:2px}
.sk-comment{width:7px;height:7px;border-radius:50%;background:var(--acc,#d9480f);border:1px solid var(--bg)}
.sk-photo{width:11px;height:11px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:var(--ink);border:2px solid var(--bg)}
.sk-head{position:absolute;background:var(--ink);pointer-events:none}.sk-h .sk-head{top:-4px;bottom:-4px;width:2px}.sk-v .sk-head{left:-4px;right:-4px;height:2px}
.sk-mini{display:block;max-width:100%;height:10px;margin-top:4px}
`;
