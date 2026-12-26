import { DESK, NARROW, PHONE } from './widths.ts';
import { t as uiText } from './i18n.ts';
// Object pages on a phone (U90, docs/UX.md "Object pages on a phone"): a song,
// a setlist, a session, a take. On a phone such a page drops the global top bar
// for one compact header: back, the object's title (a meta line under it), and
// ⋯ for the secondary actions as a bottom sheet. The header sticks to the top of
// the page's scroller and collapses to its title row once the page scrolls.
//
// The mechanism is the header itself: a view that renders an .objhead takes
// object-page mode while it is the active view (CSS :has, so leaving the view,
// or redrawing it without a header, gives the top bar back without bookkeeping).
// From 701 px wide the header is not shown and the page keeps its own layout.
//
//   objectHead(host, { back, backLabel, title, sub, chip, tool, more, moreLabel, scroll })
//
// host: the element the header lives in (first in the page's scroll area);
// back: the parent page, used when this page was opened from outside the app
// (a link, a notification, a reload); otherwise back returns where you came from.
// more: builds the sheet's items when ⋯ is tapped (core.ts CtxItem, with headings
// for groups). The rest of the shell that the hidden top bar holds follows them
// (P0-22): Meldingen with its count, the band (a submenu to switch, join or
// start one) and the band search; ⋯ carries the unread count. chip: a small button beside the title
// on the same row (a song's status: the loop position, tap to change it).
// tool: one icon button beside ⋯ for the page's own panel that a person opens
// on this page itself (a song's Opmaak), so it is not a sheet away.
// scroll: an inner scroller below the header (a song's sheet) that collapses it too.
import { esc, menu, nav, tapNow, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { t as tr } from './i18n.ts';

// One session across all mounted objects. The session owns behaviour and
// permissions. On a phone its control needs a visible anchor inside the object.
type Session = { label: string; resume: boolean; run: (anchor: HTMLElement) => void };
let session: Session | undefined;
export function objectSession(next?: Session) {
  if (next?.label === session?.label && next?.resume === session?.resume) return;
  session = next;
  document.querySelectorAll<HTMLButtonElement>('.objhead .objsamen').forEach(paintSession);
}
function paintSession(b: HTMLButtonElement) {
  b.hidden = !session;
  if (!session) return;
  b.classList.toggle('resume', session.resume);
  const title = tr('object.together') + ' · ';
  b.setAttribute('aria-label', title + session.label);
  if (!session.resume) b.setAttribute('aria-haspopup', 'menu');
  else b.removeAttribute('aria-haspopup');
  b.innerHTML = `<span>${esc(title)}</span>${esc(session.label)}`;
}

const search = () => document.querySelector<HTMLButtonElement>('#srchBtn:not([hidden])');
const bell = () => document.querySelector<HTMLButtonElement>('#noticeBtn:not([hidden])');
/** The band chip's menu as one submenu row (bands.ts registers it: it owns the band list). */
let bandRow: (() => CtxItem | null) | undefined;
export function objectBand(row: () => CtxItem | null) { bandRow = row }

/** The top bar's controls the object header stands in for on a phone, for ⋯'s sheet. */
function shellItems(): CtxItem[] {
  const out: CtxItem[] = [];
  if (!phoneWidth()) return out; // the desk top bar still holds them
  const b = bell();
  if (b) {
    const n = b.querySelector('.nb')?.textContent?.trim();
    out.push({ ...proxyItem(b, tr('shell.noticesLabel')), badge: n || undefined, action: 'objectNotices' });
  }
  const band = bandRow?.();
  if (band) out.push({ ...band, action: 'objectBand' });
  const s = search();
  if (s) out.push({ ...proxyItem(s, tr('search.label')), action: 'objectSearch' });
  return out;
}

/** The unread count on ⋯: the bell's number, or a dot for news in another band. */
function paintUnread(more: HTMLButtonElement) {
  const n = phoneWidth() ? bell()?.querySelector('.nb')?.textContent?.trim() ?? '' : '';
  const elsewhere = !n && phoneWidth() && !!document.querySelector('#bandBtn .bdot');
  let badge = more.querySelector<HTMLElement>('.objnb');
  if (!n && !elsewhere) { badge?.remove(); more.setAttribute('aria-label', more.dataset.label ?? tr('rail.more')); return }
  if (!badge) { badge = document.createElement('span'); badge.className = 'objnb'; badge.setAttribute('aria-hidden', 'true'); more.append(badge) }
  badge.classList.toggle('dot', !n);
  badge.textContent = n;
  const base = more.dataset.label ?? tr('rail.more');
  more.setAttribute('aria-label', n ? `${base} · ${tr('chatlabels.noticeCount', { n })}` : `${base} · ${uiText('uiBand.ongelezenInJeAndereBands')}`);
}
const paintAll = () => document.querySelectorAll<HTMLButtonElement>('.objhead .objmore').forEach(paintUnread);
let watching = false;
/** The bell and the band chip keep updating while the top bar is hidden: follow them. */
function watchShell() {
  const top = document.querySelector('header.top');
  if (watching || !top) return;
  watching = true;
  new MutationObserver(paintAll).observe(top, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
}

// The kladblok of the evening (kladblok.ts): during an evening its button sits
// beside Samen on a phone; outside one it is an item under ⋯. Hooks, so this
// file stays free of the kladblok's imports.
let padToggle: (() => void) | undefined, padItem: (() => CtxItem | null) | undefined;
let padShown = false, padOpen = false;
export function setPadHooks(toggle: () => void, item: () => CtxItem | null) { padToggle = toggle; padItem = item }
/** Hoe werkt dit? when the place's head has no room for it (help.ts, F22): one item in this ⋯ menu. */
let helpItem: (() => CtxItem | null) | undefined;
export function setHelpItem(item: () => CtxItem | null) { helpItem = item }
/** The same item for a page's own ⋯ where it has no object head (a desk, F23): appended last, after a line. */
export const withHelpItem = (items: CtxItem[]): CtxItem[] => { const hi = helpItem?.(); return hi ? [...items, ...(items.length ? ['-' as const] : []), hi] : items };
export function objectPad(shown: boolean, open: boolean) {
  padShown = shown; padOpen = open;
  document.querySelectorAll<HTMLButtonElement>('.objhead .objpad').forEach(paintPad);
}
function paintPad(b: HTMLButtonElement) {
  b.hidden = !padShown;
  b.setAttribute('aria-expanded', String(padOpen));
}

export interface ObjectHead {
  back: string; backLabel: string; title: string; sub?: string;
  chip?: { label: string; icon?: string; tip?: string; run: (el: HTMLElement) => void };
  tool?: { icon: string; label: string; tip?: string; pressed?: boolean; run: (el: HTMLElement) => void };
  more?: () => CtxItem[]; moreLabel?: string; menuTitle?: string;
  scroll?: HTMLElement | null;
}

export const phoneWidth = () => matchMedia(PHONE).matches;

/** The previous history entry belongs to this app (core.ts stamps every entry it pushes). */
const cameFromApp = () => ((history.state as { akEntry?: number } | null)?.akEntry ?? 1) > 1;

const specs = new WeakMap<HTMLElement, ObjectHead>();
/** The scrolled area holding the header (whichever ancestor really scrolls). */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let a = el.parentElement; a; a = a.parentElement) if (a.scrollTop > 0) return a;
  return null;
}
const collapse = (h: HTMLElement) => h.classList.toggle('min', Math.max(scroller(h)?.scrollTop ?? 0, specs.get(h)?.scroll?.scrollTop ?? 0) > 24);
/** An inner scroller (ObjectHead.scroll) and the header it collapses. */
const follows = new WeakMap<HTMLElement, HTMLElement>();
let listening = false;

/** Mount or refresh the object header in host. Cheap to call on every redraw. */
export function objectHead(host: HTMLElement, o: ObjectHead): HTMLElement {
  ensureCss();
  let h = host.querySelector<HTMLElement>(':scope > .objhead');
  if (!h) {
    h = document.createElement('header');
    h.className = 'objhead';
    h.innerHTML = `<a class="objback btn" href=""></a><div class="objt"><div class="objrow"><div class="objidentity"><h2 class="objtitle"></h2><span class="objoffline" role="status" data-i18n="shell.offline">${esc(tr('shell.offline'))}</span><button type="button" class="objsamen" hidden></button></div><button type="button" class="objchip" data-objchip aria-haspopup="menu" hidden></button></div><p class="objsub small"></p></div><button type="button" class="objpad" hidden aria-controls="pad"></button><button type="button" class="objtool" hidden></button><button type="button" class="objmore" aria-haspopup="menu" aria-expanded="false">${icon('dots')}</button>`;
    host.prepend(h);
    const pad = h.querySelector<HTMLButtonElement>('.objpad')!;
    pad.innerHTML = icon('pad');
    pad.setAttribute('aria-label', tr('pad.title'));
    pad.onclick = () => padToggle?.();
    paintPad(pad);
    const together = h.querySelector<HTMLButtonElement>('.objsamen')!;
    together.onclick = () => session?.run(together);
    paintSession(together);
    const back = h.querySelector<HTMLAnchorElement>('.objback')!;
    back.addEventListener('click', e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
      e.preventDefault(); e.stopPropagation();
      if (cameFromApp()) history.back(); else nav(specs.get(h!)!.back);
    });
    const chip = h.querySelector<HTMLButtonElement>('.objchip')!;
    chip.addEventListener('click', () => specs.get(h!)?.chip?.run(chip));
    const tool = h.querySelector<HTMLButtonElement>('.objtool')!;
    tool.addEventListener('click', () => specs.get(h!)?.tool?.run(tool));
    const more = h.querySelector<HTMLButtonElement>('.objmore')!;
    more.addEventListener('click', () => {
      const s = specs.get(h!);
      const items: CtxItem[] = [...(s?.more?.() ?? [])];
      const pi = padItem?.();
      if (pi) { if (items.length) items.push('-'); items.push(pi) }
      const hi = helpItem?.();
      if (hi) { if (items.length) items.push('-'); items.push(hi) }
      const shell = shellItems();
      if (shell.length && items.length) items.push('-');
      items.push(...shell);
      if (items.length) menu(more, items, s?.menuTitle ?? s?.moreLabel ?? tr('rail.more'), 'end', { sheet: true });
    });
  }
  specs.set(h, o);
  const back = h.querySelector<HTMLAnchorElement>('.objback')!;
  back.setAttribute('href', o.back);
  back.setAttribute('aria-label', uiText('venue.back'));
  back.dataset.tip = `${uiText('uiShell.terugAndersNaar')} ` + o.backLabel + ')';
  if (!back.firstChild) back.innerHTML = icon('back');
  const t = h.querySelector<HTMLElement>('.objtitle')!;
  if (t.textContent !== o.title) t.textContent = o.title;
  const sub = h.querySelector<HTMLElement>('.objsub')!;
  sub.textContent = o.sub ?? ''; sub.hidden = !o.sub;
  const chip = h.querySelector<HTMLButtonElement>('.objchip')!;
  chip.hidden = !o.chip;
  if (o.chip) {
    const html = `${o.chip.icon ? icon(o.chip.icon) : ''}<span>${esc(o.chip.label)}</span>${icon('down')}`;
    if (chip.innerHTML !== html) chip.innerHTML = html;
    chip.setAttribute('aria-label', o.chip.tip ? `${o.chip.label}: ${o.chip.tip}` : o.chip.label);
    if (o.chip.tip) chip.dataset.tip = o.chip.tip; else delete chip.dataset.tip;
  }
  const tool = h.querySelector<HTMLButtonElement>('.objtool')!;
  tool.hidden = !o.tool;
  if (o.tool) {
    if (tool.dataset.ic !== o.tool.icon) { tool.innerHTML = icon(o.tool.icon); tool.dataset.ic = o.tool.icon }
    tool.setAttribute('aria-label', o.tool.label);
    if (o.tool.pressed === undefined) tool.removeAttribute('aria-pressed');
    else tool.setAttribute('aria-pressed', String(o.tool.pressed));
    if (o.tool.tip) tool.dataset.tip = o.tool.tip; else delete tool.dataset.tip;
  }
  if (o.scroll) follows.set(o.scroll, h);
  const more = h.querySelector<HTMLButtonElement>('.objmore')!;
  more.hidden = !o.more && !shellItems().length && !padItem?.();
  more.dataset.label = o.moreLabel ?? tr('rail.more');
  paintUnread(more);
  watchShell();
  if (!listening) {
    listening = true;
    // One listener for every page: a scroll anywhere collapses the headers inside the area that scrolled.
    document.addEventListener('scroll', e => {
      const t = e.target;
      if (!(t instanceof HTMLElement)) return;
      for (const x of t.querySelectorAll<HTMLElement>('.objhead')) x.classList.toggle('min', t.scrollTop > 24);
      const f = follows.get(t);
      if (f?.isConnected && specs.get(f)?.scroll === t) f.classList.toggle('min', t.scrollTop > 24);
    }, { capture: true, passive: true });
  }
  collapse(h);
  return h;
}

/** Remove the header (the page is no longer an object page, for example the library). */
export function dropObjectHead(host: HTMLElement | null) { host?.querySelector(':scope > .objhead')?.remove() }

/** A menu item that taps a control of the page (hidden on a phone in favour of the sheet). */
export function proxyItem(el: HTMLElement, label?: string): CtxItem {
  const svg = el.querySelector('svg.ic')?.outerHTML;
  const pressed = el.getAttribute('aria-pressed');
  const text = label ?? (el.getAttribute('aria-label') && !el.textContent?.trim() ? el.getAttribute('aria-label')! : el.textContent!.replace(/\s+/g, ' ').trim());
  return { label: text, lead: svg ?? '', on: pressed === 'true', off: (el as HTMLButtonElement).disabled, run: tapNow(el) };
}

let css = false;
function ensureCss() {
  if (css) return; css = true;
  document.head.append(Object.assign(document.createElement('style'), { id: 'objCss', textContent: CSS }));
}
// The head itself; on a phone it replaces the top bar, and between 701 and 1099 the song's
// one pane carries it under the desk top bar instead of the desk title row (S97 V3).
const HEAD = `
  .objhead{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;gap:4px;position:sticky;top:0;z-index:7;
    margin:0 0 8px;padding:calc(4px + var(--safe-t,0px)) 2px 4px;background:var(--bg);border-bottom:1px solid var(--line)}
  .objhead:has(>.objtool:not([hidden])),.objhead:has(>.objpad:not([hidden])){grid-template-columns:44px minmax(0,1fr) 44px 44px}
  .objhead:has(>.objtool:not([hidden])):has(>.objpad:not([hidden])){grid-template-columns:44px minmax(0,1fr) 44px 44px 44px}
  .objhead .objpad[hidden]{display:none}
  .objhead .objpad[aria-expanded=true]{background:var(--sel,var(--line))}
  .objhead .objtool[aria-pressed=true]{background:var(--sel,var(--line))}
  .objhead .objtool[hidden]{display:none}
  .objhead .objback,.objhead .objpad,.objhead .objtool,.objhead .objmore{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;min-height:44px;padding:0;border:0;background:none;border-radius:10px;color:var(--ink)}
  .objhead .objback .ic,.objhead .objpad .ic,.objhead .objtool .ic,.objhead .objmore .ic{width:22px;height:22px}
  .objhead .objmore[hidden]{display:none}
  .objhead .objmore{position:relative}
  .objnb{position:absolute;top:4px;right:2px;min-width:17px;line-height:17px;border-radius:10px;padding:0 3px;background:var(--acc);color:#fff;font-size:11px;font-weight:600;text-align:center}
  .objnb.dot{min-width:0;width:9px;height:9px;padding:0;top:9px;right:8px}
  .objt{min-width:0}
  .objrow{display:flex;align-items:center;gap:6px;min-width:0}
  .objidentity{flex:0 1 auto;min-width:0;position:relative}
  .objoffline,.objsamen[hidden],body.offline .objsamen{display:none}
  body.offline .objoffline,.objsamen{display:block;color:var(--ink);font-size:12px;font-weight:600;line-height:20px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .objhead .objsamen{width:100%;border:0;background:none;color:var(--link,var(--ink));min-height:0;padding:0;text-align:left;text-decoration:underline;text-underline-offset:2px}
  .objsamen::before{content:"";position:absolute;inset:calc(50% - 22px) 0}
  body.offline .objoffline,.objhead .objsamen.resume{background:#ffe5ad;color:#563610;border-radius:4px;padding-inline:4px}
  :is(body.offline .objhead,.objhead:has(.objsamen:not([hidden]))) .objsub{display:none}
  :is(body.offline .objhead,.objhead:has(.objsamen:not([hidden]))) .objidentity{flex:1;container-type:inline-size}
  @container(max-width:135px){.objsamen span{display:none}}
  @media(max-width:420px){
    #vSongs :is(body.offline .objhead,.objhead:has(.objsamen:not([hidden]))) .objchip.stat span{display:none}
    #vSongs :is(body.offline .objhead,.objhead:has(.objsamen:not([hidden]))) .objchip.stat{min-width:44px;padding-inline:5px}
  }
  .objtitle{min-width:0;font-size:17px;line-height:22px;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .objchip{flex:none;display:inline-flex;align-items:center;gap:3px;min-height:28px;max-width:52%;padding:0 6px 0 7px;border:1px solid var(--line);border-radius:14px;background:var(--card);color:var(--ink);font-size:12.5px;font-weight:600;position:relative}
  .objchip[hidden]{display:none}
  .objchip::before{content:"";position:absolute;inset:-8px -4px}
  .objchip span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  .objchip .ic{width:14px;height:14px;flex:none}
  .objsub{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:18px}
  .objhead.min .objsub{display:none}
  .objhead.min{padding-bottom:2px}
`;
const CSS = `
.objhead{display:none}
@media${PHONE}{
  body:has(.view.active .objhead) > header.top{display:none}
${HEAD}}
@media${DESK} and ${NARROW}{#vSongs .song{
${HEAD}}}
`;
