// The shared parts of the overview pages (UX §4ad, *Shared parts*): Kop,
// Tegels, Lijst with Rij rows, and Voet. Vandaag uses them now; Ik and Band
// → Overzicht reuse them. Pure HTML builders (no fetching, no DOM state), so
// a unit test can pin them; style() adds the CSS once.
import { icon } from './icons.ts';
import { SPOOR_CSS } from './spoor.ts';

import { locale, t } from './i18n.ts';
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));

/** The mascot's mood from the summary's kind: nod when nothing waits, look
 * (it follows the pointer) when something does, a wink on a first visit. */
export type Kind = 'calm' | 'waiting' | 'welcome';
const MOOD: Record<Kind, string> = { calm: 'nod', waiting: '', welcome: 'wink' };

export interface Kop {
  /** The picture: a date block (Vandaag), a picture or a logo (already HTML). */
  pic: string;
  title: string;
  context?: string;
  summary?: string;
  kind?: Kind;
  /** Something is urgent (Nu): the summary reads as a larger headline (UX §4ag). */
  urgent?: boolean;
}
const date = () => new Intl.DateTimeFormat(locale(), { weekday: 'short', day: 'numeric', month: 'short' });
/** Vandaag's picture: the day in a block ("DO / 19"). */
export function dateBlock(d: Date): string {
  const day = date().formatToParts(d).find(p => p.type === 'weekday')?.value.replace('.', '') ?? '';
  return `<span class="tkday" aria-hidden="true"><small>${esc(day.toUpperCase())}</small><b>${d.getDate()}</b></span>`;
}
export function kop(k: Kop): string {
  return `<header class="tkop${k.urgent ? ' urgent' : ''}">${k.pic}<div class="tkoptext"><h2>${esc(k.title)}</h2>
    ${k.context ? `<span class="tkctx">${esc(k.context)}</span>` : ''}
    ${k.summary ? `<p class="tksum" role="status">${esc(k.summary)}</p>` : ''}</div>
    <akkoord-mascot follow data-mood="${MOOD[k.kind ?? 'calm']}" aria-hidden="true"></akkoord-mascot></header>`;
}

export interface Tile {
  id: string;
  /** The question, small above the value. */
  title: string;
  /** The large value (a date, a number, a name). */
  value?: string;
  /** One or two short lines under it. */
  lines?: string[];
  /** Extra HTML (buttons, small links) below the lines; makes the tile a card, not one link. */
  extra?: string;
  /** The tile's home: the whole tile links there (without extra). */
  href?: string;
  /** Marks the link as another band's (main.ts keeps the URL as it is). */
  band?: boolean;
  wide?: boolean;
  /** Only the first tile of a page. */
  accent?: boolean;
  /** The foot of the tile: a quiet link. */
  more?: { href: string; label: string };
  /** A short line above the question (a station of the Spoor this tile stands in for). */
  kicker?: string;
  /** The urgency in words after the question (UX §4ag: never by colour alone). */
  badge?: string;
  /** A second face (start page motion): plain text, shown now and then instead of the first. */
  back?: { q: string; v: string };
  /** More attributes on the section (already escaped by the caller). */
  attrs?: string;
}
/** One tile. A tile without a value, lines or extra is left out. */
export function tile(t: Tile): string {
  if (!t.value && !t.lines?.length && !t.extra) return '';
  const cls = `tile${t.wide ? ' wide' : ''}${t.accent ? ' accent' : ''}${t.back ? ' tflip' : ''}`;
  const head = `${t.kicker ? `<span class="tkick">${esc(t.kicker)}</span>` : ''}<span class="tq">${esc(t.title)}${t.badge ? `<span class="tu"> · ${esc(t.badge)}</span>` : ''}</span>${t.value ? `<b class="tv">${esc(t.value)}</b>` : ''}
    ${(t.lines ?? []).map(l => `<span class="tl">${esc(l)}</span>`).join('')}`;
  // The second face turns over the head only, so the tile's rows and buttons stay in reach.
  const body = head + (t.back ? `<span class="tback" aria-hidden="true"><span class="tq">${esc(t.back.q)}</span><b class="tv">${esc(t.back.v)}</b></span>` : '');
  const more = t.more ? `<a class="tmore" href="${esc(t.more.href)}">${esc(t.more.label)} ${icon('right')}</a>` : '';
  const open = `<section class="${cls}" id="${esc(t.id)}"${t.attrs ? ' ' + t.attrs : ''}>`;
  if (t.extra || !t.href) return `${open}${t.href ? `<a class="tmain" href="${esc(t.href)}"${t.band ? ' data-band-link' : ''}>${body}</a>` : `<div class="tmain">${body}</div>`}${t.extra ?? ''}${more}</section>`;
  return `${open}<a class="tmain" href="${esc(t.href)}"${t.band ? ' data-band-link' : ''}>${body}<span class="tgo">${icon('right')}</span></a>${more}</section>`;
}
export const tiles = (ts: Tile[]) => {
  const html = ts.map(tile).filter(Boolean);
  return html.length ? `<div class="tgrid">${html.join('')}</div>` : '';
};

export interface Row {
  icon: string;
  title: string;
  hint?: string;
  href?: string;
  /** Inline buttons (votes, RSVP); the row is then no link. */
  inline?: string;
  /** data-* attributes for the row (already escaped by the caller via attrs()). */
  data?: Record<string, string | number>;
}
const attrs = (d?: Record<string, string | number>) => Object.entries(d ?? {}).map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
/** One Rij: line icon, title, hint, then a chevron or inline buttons. */
export function row(r: Row): string {
  const text = `<span class="ri">${icon(r.icon)}</span><span class="rt"><b>${esc(r.title)}</b>${r.hint ? `<small>${esc(r.hint)}</small>` : ''}</span>`;
  if (r.inline !== undefined) return `<div class="jdrow trow"${attrs(r.data)}>${text}<span class="rb">${r.inline}</span></div>`;
  return `<a class="jdrow trow" href="${esc(r.href ?? '#')}"${attrs(r.data)}>${text}${icon('right')}</a>`;
}
/** A titled card of rows: groups each with an optional subheading, and Alles tonen past max. */
export function list(id: string, title: string, groups: { name?: string; rows: string[] }[], max = 8, attrs = '', cls = '', action = ''): string {
  const all = groups.filter(g => g.rows.length);
  if (!all.length) return '';
  let left = max, hidden = 0;
  const html = all.map(g => {
    const shown = g.rows.map(r => left-- > 0 ? r : (hidden++, r.replace(/^<(a|div) class="jdrow trow"/, '<$1 hidden class="jdrow trow"')));
    return `${g.name ? `<h4 class="tgroup">${esc(g.name)}</h4>` : ''}${shown.join('')}`;
  }).join('');
  const total = all.reduce((n, g) => n + g.rows.length, 0);
  return `<section class="jcard tlist${cls ? ' ' + cls : ''}" id="${esc(id)}"${attrs ? ' ' + attrs : ''}><div class="jhead"><h3>${esc(title)}${total ? ` <span class="small">· ${total}</span>` : ''}</h3>${action}</div>${html}
    ${hidden ? `<button type="button" class="sm tall" data-all>${t('firstday.showAll')}</button>` : ''}</section>`;
}
/** Quiet links at the foot of a page. */
export const foot = (links: { href: string; label: string }[]) =>
  links.length ? `<footer class="tfoot">${links.map(l => `<a href="${esc(l.href)}">${esc(l.label)}</a>`).join(' · ')}</footer>` : '';

/** Alles tonen inside box: show the hidden rows. The Kop's mascot plays its mood once. */
export function bindList(box: HTMLElement) {
  const m = box.querySelector<HTMLElement & { play?: (s: string) => void }>('.tkop akkoord-mascot[data-mood]');
  if (m?.dataset.mood) setTimeout(() => m.play?.(m.dataset.mood!), 200);
  box.querySelectorAll<HTMLButtonElement>('.tlist [data-all]').forEach(b => b.onclick = () => {
    const card = b.closest('.tlist')!;
    card.querySelectorAll<HTMLElement>('.trow[hidden]').forEach(r => r.hidden = false);
    b.remove();
  });
}

const CSS = `
.tkop{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:16px;align-items:center}
.tkop akkoord-mascot{width:64px;height:64px}
.tkday{display:grid;place-items:center;width:64px;height:68px;border-radius:12px;background:var(--card);border:1px solid var(--line);line-height:1}
.tkday small{font-size:12px;font-weight:700;color:var(--accent-text);letter-spacing:.04em}
.tkday b{font:800 28px Archivo,Inter,sans-serif}
.tkoptext{display:grid;gap:2px}
.tkoptext h2{font-size:30px}
.tkctx{color:var(--mut);font-size:14px}
.tksum{margin:4px 0 0;font-size:16px}
.troles{display:grid;gap:0}
.troles .trow{padding:10px 0;min-height:44px;box-sizing:border-box}
.tgrid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}
.tile{display:grid;align-content:start;gap:6px;min-width:0;padding:14px 16px;background:var(--card);border:1px solid var(--line);border-radius:14px}
.tile.wide{grid-column:span 2}
.tile .tmain{display:grid;gap:4px;color:var(--ink);text-decoration:none;position:relative;min-width:0}
.tile a.tmain:hover .tq,.tile a.tmain:focus-visible .tq{color:var(--accent-text)}
.tile .tq{font-size:13px;font-weight:700;color:var(--mut)}
.tile .tkick{display:block;font-size:12px;font-weight:700;color:var(--accent-text);text-transform:uppercase;letter-spacing:.04em}
.tile .tv{font:800 26px/1.15 Archivo,Inter,sans-serif;color:var(--ink);overflow-wrap:anywhere}
.tile.accent{border-color:color-mix(in srgb,var(--acc) 45%,var(--line))}
.tile.accent .tv{color:var(--accent-text)}
.tile .tl{font-size:14px;color:var(--mut);overflow-wrap:anywhere}
.tile .tgo{position:absolute;right:0;top:0;color:var(--mut)}
.tile .tgo svg,.tmore svg{width:16px;height:16px;vertical-align:-3px}
.tile .tmore{font-size:13.5px;justify-self:start;color:var(--accent-text);text-decoration:none;font-weight:600}.tile .tmore:hover{text-decoration:underline}
.tile .tlines{display:grid;gap:0;border-top:1px solid var(--line)}.tile .tline{display:flex;align-items:center;gap:8px;min-height:44px;padding:4px 0;border:0;border-bottom:1px solid var(--line);background:none;color:inherit;font:inherit;font-size:14.5px;text-align:left;text-decoration:none;cursor:pointer;width:100%}.tile .tline span{flex:1;min-width:0;color:var(--mut);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.tile .tline svg{width:16px;height:16px;flex:none;color:var(--accent-text)}.tile .tline:hover b{text-decoration:underline}
.tile .tkomrow{display:flex;align-items:center;gap:8px;border-bottom:1px solid var(--line)}.tile .tkomrow:has(.tkcov){flex-wrap:wrap;padding-bottom:8px}.tile .tkcov{flex-basis:100%;display:flex;align-items:flex-start;gap:6px;margin:-2px 0 0;color:var(--mut);overflow-wrap:anywhere}.tile .tkcov svg{width:14px;height:14px;flex:none;margin-top:2px}.tile .tkomrow .tline{border-bottom:0;flex:1;min-width:0}.tile .tkans{display:flex;gap:8px;flex:none}.tile .tkans button{min-height:44px;min-width:44px}
.tile .tregel .tkans{align-items:center}@media (max-width:700px){.tile .tregel.acts{flex-wrap:wrap;padding-bottom:8px}.tile .tregel.acts .tline{flex-basis:100%}.tile .tregel.acts .tkans{flex:1 1 100%;flex-wrap:wrap}.tile .tregel.acts .tkans button{flex:1 1 0}}.tile .tregeldone{display:inline-flex;align-items:center;gap:4px;min-height:44px;color:var(--mut);white-space:nowrap}.tile .tregeldone svg{width:14px;height:14px}
@media(max-width:700px){.tile .tkomrow.ans{flex-wrap:wrap;padding-bottom:8px}.tile .tkomrow.ans .tkans{flex-basis:100%}.tile .tkomrow.ans .tkans button{flex:1}
  .tile .tkomrow.ans.same{padding-block:6px}.tile .tkomrow.ans.same .tkom{flex:none;width:auto}.tile .tkomrow.ans.same .tkom>span{display:none}.tile .tkomrow.ans.same .tkans{flex:1 1 200px}}
.tile .tready{display:inline-flex;align-items:center;gap:4px;min-height:44px;justify-self:start;font-size:14.5px;font-weight:600;color:var(--accent-text);text-decoration:none}.tile .tready:hover{text-decoration:underline}.tile .tready svg{width:16px;height:16px}
.tile .row{gap:6px;flex-wrap:wrap}
#tLive .row .btn{min-height:44px;padding:0 16px}
.tile .tsub{display:block;font-size:14px;color:var(--ink);text-decoration:none;padding:3px 0}
.tile .tsub small{color:var(--mut)}
.tile .tnext{list-style:none;margin:6px 0 0;padding:0;display:grid}
.tile .tnext .tnh{font-size:13px;font-weight:700;color:var(--mut);padding:2px 0 4px}
.tile .tnrow{display:flex;gap:12px;align-items:center;padding:8px 0;border-top:1px solid var(--line);color:var(--ink);text-decoration:none}
.tile .tnrow .rt{display:grid;min-width:0}.tile .tnrow small{color:var(--mut)}
.tile .tnrow:hover b{text-decoration:underline}
.tile .tnday{flex:none;display:grid;place-items:center;align-content:center;width:40px;height:42px;border-radius:8px;background:var(--card);border:1px solid var(--line);line-height:1.1}
.tile .tnday small{font-size:10px;font-weight:700;color:var(--accent-text)}.tile .tnday b{font:800 17px Archivo,Inter,sans-serif}
.tlist .tgroup{margin:10px 0 0;font-size:13px;color:var(--mut);text-transform:none}
.tlist .tgroup.decide{color:var(--accent-text)}
.trow{gap:12px}
.trow .ri{flex:none;color:var(--mut);display:grid}.trow .ri svg{width:20px;height:20px}
.trow .rt{flex:1;min-width:0}
.trow .rb{display:flex;gap:6px;flex-wrap:wrap;justify-content:flex-end}
.trow .rb .bkreq{flex-basis:100%}
.jcard .trow a.rl{flex:1;min-width:0;display:flex;align-items:center;gap:12px;color:var(--ink);text-decoration:none}.jcard .trow a.rl:hover,.jcard .trow a.rl:focus-visible{color:var(--accent-text)}
.tlist .tall{justify-self:start;margin-top:6px}
.tfoot{color:var(--mut);font-size:14px}
.toff{display:flex;gap:10px;align-items:center;padding:10px 14px;border:1px dashed var(--line);border-radius:12px;color:var(--mut)}

/* The start page (UX §4ag): weighted tiles under a day ribbon. tiling.ts places
   each tile for both widths (--dc/--dr at a desk, --pc/--pr on a phone). */
#vToday .tkop h2{font-size:15px;color:var(--mut);font-weight:700}
#vToday .tksum{font:800 30px/1.08 Archivo,Inter,sans-serif;letter-spacing:-.01em;text-wrap:balance;margin:2px 0 0}
#vToday .tkop.urgent .tksum{font-size:40px}
#vToday .tkop.long .tksum{font-size:24px}
.tribbon ol{list-style:none;margin:0;padding:8px 0 0;border-top:2px solid var(--ink);display:grid;grid-template-columns:repeat(14,minmax(0,1fr));gap:4px}
.tribbon .rd{min-height:62px;padding:3px 4px;border-radius:6px;min-width:0}
.tribbon .wd{display:block;font-size:11px;color:var(--mut);text-transform:uppercase;font-weight:700;white-space:nowrap;overflow:hidden}
/* A day word too wide for its day (AUJOURD'HUI at a desk, S75) gives way to the short weekday; screen readers keep the word. */
.tribbon .wd.short .wl{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)}.tribbon .wd.short .ws{display:inline}.tribbon .today .ws{color:var(--accent-text)}
.tribbon .dn{font:800 17px Archivo,Inter,sans-serif}
.tribbon .today{background:var(--card)}.tribbon .today .dn{color:var(--accent-text)}
.tribbon .we{background:color-mix(in srgb,var(--card) 50%,transparent)}
.tribbon .rev{display:block;margin-top:4px;font-size:11.5px;font-weight:600;line-height:1.2;color:var(--ink);text-decoration:none;min-width:0}
.tribbon .rl{display:flex;align-items:center;gap:4px;white-space:nowrap}
.tribbon .rt{font-variant-numeric:tabular-nums}
.tribbon .kw{display:block;white-space:nowrap;overflow:hidden;color:var(--mut);font-weight:500}
.tribbon .kw.nofit{visibility:hidden;height:0}
.tribbon .ws{display:none}
.tribbon .rev:hover .rt,.tribbon .rev:hover .kw{text-decoration:underline}
.mk{flex:none;width:10px;height:10px;border-radius:2px;border:2px solid var(--c)}
.mk-gig{background:var(--c)}
.mk-ask{border-style:dashed}
.mk-jam{border-radius:50%}
.mk-other{border-radius:50%;background:var(--c);width:8px;height:8px}
.rnext{display:none;margin:-6px 0 0;font-size:13.5px;color:var(--mut)}.rnext b{color:var(--ink)}.rnext .rn{display:block}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.tgrid.tiled{grid-template-columns:repeat(12,minmax(0,1fr));grid-auto-rows:minmax(84px,auto);gap:10px}
.tiled>*{grid-column:var(--dc);grid-row:var(--dr);margin:0;min-width:0;position:relative;border-radius:6px}
.tiled>.tlist{align-content:start}
.tile .tu{font-weight:600}
.tile .tquote{margin:0;font-size:15px;line-height:1.35;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.tile .trows .trow{padding:8px 0}
.tile .tback{display:none;position:absolute;inset:0;align-content:start;gap:4px;overflow:hidden}
.tile.flipped .tback{display:grid}
.tile.flipped .tmain>:not(.tback){visibility:hidden}
.tquick{display:flex!important;align-items:center;gap:12px;flex-wrap:wrap}.tquick .row{gap:8px}
.tquick [data-q=record]{order:9}.tquick[hidden]{display:none!important}
/* A tile's quiet menu (UX §4af Personalisation): ⋯ in the corner, the question keeps clear of it. */
.tiled .tile .tmenu{position:absolute;top:4px;right:4px;width:36px;height:36px;min-height:0;padding:0;display:grid;place-items:center;border:0;background:none;color:var(--mut);border-radius:8px;z-index:1}
.tiled .tile .tmenu:hover,.tiled .tile .tmenu:focus-visible{background:color-mix(in srgb,var(--ink) 8%,transparent);color:var(--ink)}
.tile .tmenu svg{width:18px;height:18px}.tile:has(>.tmenu) .tq{padding-right:30px}
.tile:has(>.tmenu) .jhead{padding-right:34px}.tile:has(>.tmenu) .tgo{top:auto;bottom:0}.tquick:has(>.tmenu){padding-right:44px}
.twasoff{display:flex;align-items:center;gap:6px;margin:4px 0 0;color:var(--mut)}.twasoff svg{width:14px;height:14px;flex:none}
@media(max-width:700px){.tiled .tile .tmenu{width:44px;height:44px;top:0;right:0}.tile:has(>.tmenu) .jhead{padding-right:40px}.tquick:has(>.tmenu){padding-right:48px}}
.jdoff{display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin:18px 0 88px;color:var(--mut)}.jdoff svg{width:16px;height:16px;flex:none}.jdoff button{min-height:36px}
@media(min-width:701px){.tile .tnext .rib14,.tile .tnext.rib14{display:none}}
/* Colour, "rustig": one solid tile (the most urgent), the rest in calm fields. */
[data-colour=rustig] .tiled>[data-u="1"]{background:color-mix(in srgb,var(--action) 11%,var(--bg));border-color:transparent;box-shadow:inset 4px 0 0 var(--action)}
[data-colour=rustig] .tiled>[data-u="1"] .tu{color:var(--accent-text)}
[data-colour=rustig] .tiled>[data-u="1"][data-master]{background:var(--action);box-shadow:none;color:#fff;--ink:#fff;--mut:#ffeae4;--line:#ffffff4d;--accent-text:#fff;--card:#ffffff1f;accent-color:#fff}
[data-colour=rustig] .tiled>[data-u="1"][data-master] .tu{color:#fff}
[data-colour=rustig] .tiled>[data-u="1"][data-master] :is(button.pri,a.btn.pri){background:#fff;color:var(--action);border-color:#fff}
/* A plain button on the solid tile (Kan niet beside Kan, S49) stays on the action colour: the 12 % card tint under white text falls below AA. */
[data-colour=rustig] .tiled>[data-u="1"][data-master] :is(button,a.btn):not(.pri,.on){background:transparent}
[data-colour=rustig] .tiled>[data-u="2"]{background:var(--bg);border-color:var(--line);box-shadow:inset 3px 0 0 var(--action)}
[data-colour=rustig] .tiled>[data-u="3"]{background:var(--card)}
[data-colour=rustig] .tiled>[data-u="4"]{background:var(--bg)}
.tiled :is(button,a.btn){color:var(--ink)}
.tiled :is(button.pri,a.btn.pri){color:#fff}
.tiled .tile .tmore,.tiled .tile .tsub{color:var(--accent-text)}
/* Size classes: type and how much shows (xl, l, m, s, strip). */
.tiled>[data-sd=xl] .tv{font-size:46px}.tiled>[data-sd=l] .tv{font-size:34px}.tiled>[data-sd=m] .tv{font-size:24px}.tiled>[data-sd=s] .tv{font-size:22px}
.tiled>:is([data-sd=s],[data-sd=strip]) :is(.tmore,.tsub,.tnext,.tl~.tl),.tiled>:is([data-sd=s],[data-sd=strip])>.tl{display:none}
.tiled>.tile[data-sd=strip]:not(.tlist){display:flex;align-items:center;gap:12px;flex-wrap:wrap}
.tiled>.tile[data-sd=strip] .tmain{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;flex:1}
.tiled>.tile[data-sd=strip] .tv{font-size:18px}
@media(prefers-reduced-motion:reduce){.tile .tback{display:none!important}}
@media(max-width:700px){
  #vToday .tksum{font-size:23px}#vToday .tkop.urgent .tksum{font-size:27px}
  .tribbon ol{grid-template-columns:repeat(7,minmax(0,1fr))}
  .tribbon .far{display:none}
  .tribbon .kw{display:none}
  .tribbon .rd{min-height:54px}
  .rnext{display:block}
  .tgrid.tiled{grid-template-columns:repeat(4,minmax(0,1fr));grid-auto-rows:minmax(64px,auto);gap:8px}
  .tiled>*{grid-column:var(--pc);grid-row:var(--pr)}
  .tiled>[data-sd] .tv{font-size:22px}
  .tiled>[data-sp=xl] .tv{font-size:34px}.tiled>[data-sp=l] .tv{font-size:28px}.tiled>[data-sp=s] .tv{font-size:20px}
  .tiled>:is([data-sd=s],[data-sd=strip]) :is(.tmore,.tsub,.tnext,.tl~.tl),.tiled>:is([data-sd=s],[data-sd=strip])>.tl{display:revert}
  .tiled>:is([data-sp=s],[data-sp=strip]) :is(.tmore,.tsub,.tnext,.tl~.tl),.tiled>:is([data-sp=s],[data-sp=strip])>.tl{display:none}
  .tribbon .wl{display:none}.tribbon .ws{display:inline}.tribbon .today .ws{color:var(--accent-text)}
  #vToday .tkop.long .tksum{font-size:20px}
  .tiled>.tile[data-sd=strip]:not(.tlist){display:grid}
  .tiled>.tile[data-sp=strip]:not(.tlist){display:flex;align-items:center;gap:12px;flex-wrap:wrap}
  .tiled>.tile[data-sp=strip] .tmain{display:flex;align-items:baseline;gap:10px;flex-wrap:wrap;flex:1 1 12em}
  .tiled>.tile[data-sp=strip] .tlines{flex-basis:100%}
  .tiled>.tile[data-sp=strip] .tv{font-size:18px}
  .tquick [data-q=record]{order:0}
}
@media(max-width:1100px){.tgrid:not(.tiled){grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:560px){
  .tgrid:not(.tiled){grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .tgrid:not(.tiled) .tile.wide{grid-column:1/-1}
  .tile{padding:12px}
  .tile .tv{font-size:22px}
  .tkop{grid-template-columns:auto minmax(0,1fr) auto;gap:10px}
  .tkop akkoord-mascot{width:44px;height:44px}
  .tkday{width:48px;height:52px}.tkday b{font-size:22px}
  .tkoptext h2{font-size:24px}
  .tksum{font-size:15px}
  #jdBegin.firstweek{gap:0}
  #jdBegin.firstweek .trow{min-height:44px;padding:5px 0;gap:8px;line-height:1.28}
  #jdBegin.firstweek .rt small{margin-top:1px}
  .trow:has(.rb){flex-wrap:wrap}.trow .rb{flex-basis:100%;justify-content:flex-start}
}
@media(max-width:380px){.tgrid:not(.tiled){grid-template-columns:1fr}}
`;
let styled = false;
export function style() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style'); s.textContent = CSS + SPOOR_CSS; document.head.append(s);
}
