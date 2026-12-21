import { t as msg, tn, locale } from './i18n.ts';
// Het verloop (J53-1): a setlist drawn as a tempo map. Pure layout and SVG,
// no DOM, so the unit tests pin it; setlists.ts only feeds it and inserts it.
//
// Each song is a block as wide as its length and as high as its tempo, the
// key on top (the shown key, "Am→Bm" on a wide screen when this gig moves
// it), a mark where the tempo jumps by TEMPO_JUMP or more between two songs,
// and a caesura for a break. A song without a tempo is drawn on a neutral
// dashed line at the floor: never a guessed height. A song without a length
// gets the minimum width, like the duration strip before it. The blocks are
// links to the song, as the row's title is; they add no new tap target type.

import { TEMPO_JUMP } from './sethints.ts';
import { INK, MUT, LINE, statusColour, staffSvg, caesura, finalBar } from './staff.ts';
import { keyLabel } from '../music/keysig.ts';

export interface CurveItem {
  /** Index in the setlist's items (the row's data-i). */
  pos: number;
  brk?: boolean;
  note?: string;
  song?: number;
  title?: string;
  /** The key shown for this gig; `from` is the song's own key when the gig moves it. */
  key?: string;
  from?: string;
  bpm?: number | null;
  sec?: number;
  status?: string;
  capo?: number;
}
export interface Block { pos: number; n: number; song: number; title: string; x0: number; x1: number; y: number | null; bpm: number | null; key: string; from: string; capo: number; sec: number; status: string }
export interface Jump { x: number; y: number; from: number; to: number; a: string; b: string }
export interface Curve {
  W: number; H: number; desk: boolean; top: number; bot: number; keyY: number;
  blocks: Block[]; breaks: { x: number; w: number; pos: number; note: string }[]; jumps: Jump[];
  guides: { bpm: number; y: number }[]; lo: number | null; hi: number | null; minutes: number; untimed: number; words: string;
}

/** The tempo axis: fixed, so two sets read alike; tempos outside are drawn at the edge. */
export const BPM_MIN = 60, BPM_MAX = 180;
const clock = (sec: number) => Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0');

/** Lay the set out at width W (the visual's own width in CSS pixels). Wide (≥ 600) shows more words. */
export function layout(items: CurveItem[], W: number): Curve {
  const desk = W >= 600;
  const keyY = desk ? 14 : 12, top = desk ? 36 : 30, bot = desk ? 100 : 82, H = desk ? bot + 36 : bot + 20;
  const L = 4, R = desk ? 10 : 8, gap = desk ? 34 : 20, minW = desk ? 22 : 14;
  const songs = items.filter(i => !i.brk && i.song), breaks = items.filter(i => i.brk);
  // A break before the first song or after the last does not divide anything: no caesura.
  const first = items.findIndex(i => !i.brk && i.song), last = items.length - 1 - [...items].reverse().findIndex(i => !i.brk && i.song);
  const inner = breaks.filter(b => b.pos > items[first]?.pos && b.pos < items[last]?.pos);
  const avail = Math.max(0, W - L - R - gap * inner.length - minW * songs.length);
  const total = songs.reduce((a, s) => a + (s.sec || 0), 0);
  const y = (b: number) => bot - (Math.min(BPM_MAX, Math.max(BPM_MIN, b)) - BPM_MIN) / (BPM_MAX - BPM_MIN) * (bot - top);
  const blocks: Block[] = [], out: Curve['breaks'] = [], jumps: Jump[] = [];
  let x = L, num = 0, prev: Block | null = null;
  for (const it of items) {
    if (it.brk) {
      if (!inner.includes(it)) continue;
      out.push({ x: x + gap / 2, w: gap, pos: it.pos, note: it.note ?? '' });
      x += gap; prev = null; continue;
    }
    if (!it.song) continue;
    const w = minW + (total ? avail * (it.sec || 0) / total : avail / songs.length);
    const bpm = it.bpm && it.bpm > 0 ? Math.round(it.bpm) : null;
    const b: Block = { pos: it.pos, n: ++num, song: it.song, title: it.title ?? '', x0: x, x1: x + w, y: bpm ? y(bpm) : null, bpm, key: it.key ?? '', from: it.from ?? '', capo: it.capo ?? 0, sec: it.sec ?? 0, status: it.status ?? '' };
    if (prev && prev.bpm && bpm && Math.abs(prev.bpm - bpm) >= TEMPO_JUMP) jumps.push({ x, y: Math.min(prev.y!, b.y!), from: prev.bpm, to: bpm, a: prev.title, b: b.title });
    blocks.push(b); x += w; prev = b;
  }
  const tempos = blocks.map(b => b.bpm).filter((v): v is number => !!v);
  const lo = tempos.length ? Math.min(...tempos) : null, hi = tempos.length ? Math.max(...tempos) : null;
  const minutes = Math.round(total / 60), untimed = blocks.filter(b => !b.bpm).length;
  const guides = [80, 120, 160].map(bpm => ({ bpm, y: y(bpm) }));
  return { W, H, desk, top, bot, keyY, blocks, breaks: out, jumps, guides, lo, hi, minutes, untimed, words: words(blocks, out.length, jumps, lo, hi, minutes, untimed) };
}

/** The name in words: what the drawing tells that the rows do not (the arc, the jumps, the breaks). */
function words(blocks: Block[], breaks: number, jumps: Jump[], lo: number | null, hi: number | null, minutes: number, untimed: number): string {
  const parts = [`${tn('setlist.songs', blocks.length)}${minutes ? `, ${msg('setlist.durationMin', {n:minutes})}` : ''}`];
  parts.push(lo && hi ? (lo === hi ? `tempo ${lo} bpm` : msg('setlist.range', {low:lo, high:hi})) : msg('setlist.noTempo'));
  if (jumps.length) parts.push(`${msg(jumps.length === 1 ? 'setlist.jumpOne' : 'setlist.jumpMore', {count:jumps.length, limit:TEMPO_JUMP})}: ${jumps.map(j => msg('setlist.jump', {a:j.a, b:j.b, from:j.from, to:j.to})).join('; ')}`);
  else if (lo && hi) parts.push(msg('setlist.noJump', {limit:TEMPO_JUMP}));
  if (breaks) parts.push(breaks === 1 ? msg('setlist.oneBreak') : msg('setlist.breaks', {n:breaks}));
  if (untimed && lo) parts.push(msg('setlist.untimed', {n:untimed}));
  return msg('setlist.curveName') + ': ' + parts.join('; ') + '.';
}

const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
const r1 = (v: number) => String(Math.round(v * 10) / 10);
const pct = (v: number, W: number) => r1(v / W * 100) + '%';

/** What a block's link says: number, title, key, tempo, length, and where it goes. */
export function blockLabel(b: Block, open = true, inSet = false): string {
  return [`${b.n}. ${b.title || msg('songs.add')}`, b.key ? keyLabel(b.key) + (b.from ? ` (${msg('setlist.fromKey',{key:keyLabel(b.from)})})` : '') : msg('setlist.keyUnknown'),
    b.bpm ? `${b.bpm} bpm` : msg('setlist.tempoUnknown'), b.sec ? clock(b.sec) : msg('setlist.durationUnknown')].join(' · ') + (open ? '. ' + (inSet ? msg('setpreview.go') : msg('setlist.openSong')) : '');
}

/**
 * The visual: the SVG (role img, named in words) with one link per song laid
 * over its block. `motion` is the data-motion value (staff.ts motion()).
 */
export function draw(c: Curve, motion: 'on' | 'off' = 'off', setId?: number): string {
  const { W, H, top, bot, desk } = c;
  let grid = '', fill = '', none = '', keys = '', marks = '', foot = '', links = '';
  for (const g of c.guides) grid += `<line x1="4" x2="${r1(W - 4)}" y1="${r1(g.y)}" y2="${r1(g.y)}" stroke="${LINE}" stroke-dasharray="2 4"/>` + (desk ? `<text x="6" y="${r1(g.y - 3)}" font-size="9.5" fill="${MUT}">${g.bpm}</text>` : '');
  // The contour: one path per run of songs with a tempo, broken at a break or a song without one.
  const runs: string[] = [];
  let run = '', prev: Block | null = null;
  for (const b of c.blocks) {
    const cx = (b.x0 + b.x1) / 2, col = statusColour(b.status), wide = b.x1 - b.x0;
    const joined = !!prev && Math.abs(prev.x1 - b.x0) < .01;
    if (b.y === null) {
      if (run) { runs.push(run); run = '' }
      none += `<line class="vlnone" x1="${r1(b.x0 + 3)}" x2="${r1(b.x1 - 3)}" y1="${r1(bot - 1)}" y2="${r1(bot - 1)}" stroke="${MUT}" stroke-width="2" stroke-dasharray="3 3"/>`;
    } else {
      fill += `<rect x="${r1(b.x0 + .5)}" y="${r1(b.y)}" width="${r1(Math.max(1, wide - 1))}" height="${r1(bot - b.y)}" fill="${col}" fill-opacity=".18"/>`;
      const cont = !!run && joined && prev!.y !== null;
      if (!cont && run) { runs.push(run); run = '' }
      run += cont ? ` V${r1(b.y)} H${r1(b.x1)}` : `M${r1(b.x0)} ${r1(b.y)} H${r1(b.x1)}`;
    }
    if (desk) foot += `<line x1="${r1(b.x1)}" y1="${r1(top - 4)}" x2="${r1(b.x1)}" y2="${r1(bot)}" stroke="${LINE}"/>`;
    const shown = keyLabel(b.key), moved = !!b.from;
    if (b.key) keys += `<text x="${r1(cx)}" y="${c.keyY}" text-anchor="middle" font-size="${desk ? 11.5 : 9.5}" font-weight="700" fill="${moved ? 'var(--st-shift)' : INK}">${esc(desk && moved && wide > 52 ? keyLabel(b.from) + '→' + shown : shown)}</text>`;
    if (b.capo && wide > (desk ? 34 : 22)) keys += `<text x="${r1(cx)}" y="${c.keyY + (desk ? 12 : 10)}" text-anchor="middle" font-size="${desk ? 9.5 : 8}" fill="${MUT}">capo ${b.capo}</text>`;
    foot += `<circle cx="${r1(desk ? cx - 8 : cx)}" cy="${r1(bot + (desk ? 14 : 11))}" r="${desk ? 3.5 : 2.6}" fill="${col}"/>`;
    if (desk) foot += `<text x="${r1(cx + 2)}" y="${r1(bot + 18)}" text-anchor="middle" font-size="11" font-weight="700" fill="${MUT}">${b.n}</text>`;
    if (desk && wide > 70) foot += `<text x="${r1(cx)}" y="${r1(bot + 31)}" text-anchor="middle" font-size="10" fill="${MUT}">${esc(b.title.length > 14 ? b.title.slice(0, 13) + '…' : b.title)}</text>`;
    if (b.y === null && wide > 16) foot += `<text x="${r1(cx)}" y="${r1(bot - 7)}" text-anchor="middle" font-size="${desk ? 10 : 8.5}" fill="${MUT}">${desk && wide > 60 ? msg('setlist.noBpm') : '?'}</text>`;
    links += `<a class="vlb${b.bpm ? '' : ' none'}" href="${setId ? `/setlijsten/${setId}#set-${b.pos}` : `/liedjes/${b.song}`}" data-pos="${b.pos}" data-bpm="${b.bpm ?? ''}" style="left:${pct(b.x0, W)};width:${pct(b.x1 - b.x0, W)}" aria-label="${esc(blockLabel(b, true, !!setId))}" data-tip="${esc(blockLabel(b, false))}"></a>`;
    prev = b;
  }
  if (run) runs.push(run);
  const contour = runs.map(d => `<path class="vlline st-draw" pathLength="1" d="${d}" fill="none" stroke="${INK}" stroke-width="2.2" stroke-linejoin="round"/>`).join('');
  for (const j of c.jumps) {
    marks += `<path class="vljump" d="M${r1(j.x)} ${r1(j.y - 6)} l-4.5 -8 h9 z" fill="var(--st-jump)"/>`;
    if (desk) marks += `<text x="${r1(j.x + 7)}" y="${r1(j.y - 8)}" font-size="10.5" font-weight="700" fill="var(--st-jump)">${j.from} → ${j.to}</text>`;
  }
  for (const b of c.breaks) {
    marks += `<g class="vlbrk">${caesura(b.x, top + 22, 12, INK)}<text x="${r1(b.x)}" y="${r1(bot + (desk ? 14 : 12))}" text-anchor="middle" font-size="${desk ? 10.5 : 9}" fill="${MUT}">${msg('context.pause').toLocaleLowerCase(locale())}</text></g>`;
  }
  const svg = staffSvg(W, H, c.words, grid + foot + fill + none + contour + marks + keys + finalBar(W - 4, top - 4, bot), 'vlsvg');
  return `<div class="verloop" data-motion="${motion}" data-w="${W}">${svg}<div class="vllinks" role="group" aria-label="${esc(msg('setlist.curveSongs'))}">${links}</div></div>`;
}

/** The line above the visual: tempo range and, wide, how to read it. */
export function legend(c: Curve): string {
  const range = c.lo && c.hi ? `♩ ${c.lo === c.hi ? c.lo : c.lo + '–' + c.hi}` : msg('setlist.noTempoYet');
  const tri = '<svg class="vltri" viewBox="0 0 10 9" aria-hidden="true"><path d="M5 9 L0.5 1 h9 z" fill="var(--st-jump)"/></svg>';
  return `<div class="vlhead"><span><b>${msg('setlist.flow')}</b> · ${range}</span>${c.desk ? `<span class="vlhow">${msg('setlist.legend')}</span>` : ''}${c.jumps.length ? `<span class="vlj">${tri} ${msg('setlist.jumps')} (${TEMPO_JUMP}+)</span>` : ''}</div>`;
}

/** A compact, non-interactive outline inside the row's single button.
 * Reserve space for every song, even in a long set or without a duration. */
export function silhouette(items: CurveItem[]): string {
  const c = layout(items, Math.max(440, 50 * items.length + 16));
  if (!c.blocks.length) return '';
  const bars = c.blocks.map(b => {
    const h = b.y === null ? 3 : 5 + 17 * (c.bot - b.y) / (c.bot - c.top);
    return `<rect x="${r1(b.x0)}" y="${r1(23-h)}" width="${r1(b.x1-b.x0-3)}" height="${r1(h)}" rx="2" fill="${b.bpm ? statusColour(b.status) : MUT}"/>`;
  }).join('');
  const gaps = c.breaks.map(b => caesura(b.x, 13, 9, INK)).join('');
  return `<svg class="setarc" role="img" aria-label="${esc(c.words)}" viewBox="0 0 ${c.W} 24" preserveAspectRatio="none">${bars}${gaps}</svg>`;
}

export function biggestChange(items: CurveItem[]) {
  let jump: { a: string; from: number; to: number } | undefined;
  for (let i=1; i<items.length; i++) {
    const a=items[i-1], b=items[i];
    if (a.brk || b.brk || !a.bpm || !b.bpm) continue;
    const from = Math.round(a.bpm), to = Math.round(b.bpm);
    if (Math.abs(to-from) > (jump ? Math.abs(jump.to-jump.from) : 0)) jump = { a: a.title || '', from, to };
  }
  return jump;
}

export function nextDated<T extends { date: string }>(sets: T[], day: string) {
  return sets.reduce<T | undefined>((pick, s) => s.date >= day && (!pick || s.date < pick.date) ? s : pick, undefined);
}

export const CURVE_CSS = `
#lList .setarc{display:block;width:100%;height:24px;margin-top:3px;grid-column:1/-1}
#lNext{padding:16px 0;overflow-wrap:anywhere}
#lNext h2{margin:6px 0}
#lNext .vlwrap{margin:22px 0 14px;overflow-x:auto}
#lNext + .lempty{display:none}
@media(max-width:1099px){#lNext{display:none}#lNext + .lempty{display:grid}}

.vlwrap{margin:4px 0 2px}
.vlhead{display:flex;flex-wrap:wrap;gap:2px 14px;align-items:center;font-size:12.5px;color:var(--mut);margin:0 2px 2px}
.vlhead b{color:var(--ink);font-family:Archivo,Inter,sans-serif}
.vlhead .vlj{color:var(--accent-text);display:inline-flex;gap:4px;align-items:center}
.vltri{width:10px;height:9px}
.verloop{position:relative}
.verloop .vlsvg{display:block;width:100%;height:auto;overflow:visible}
.verloop .vllinks{position:absolute;inset:0}
.verloop .vlb{position:absolute;top:0;bottom:0;border-radius:6px}
.verloop .vlb:hover{background:color-mix(in srgb,var(--ink) 6%,transparent)}
.verloop .vlb:focus-visible{outline:2px solid var(--ink);outline-offset:-2px}
`;
