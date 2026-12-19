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
//   objectHead(host, { back, backLabel, title, sub, more, moreLabel })
//
// host: the element the header lives in (first in the page's scroll area);
// back: the parent page, used when this page was opened from outside the app
// (a link, a notification, a reload); otherwise back returns where you came from.
// more: builds the sheet's items when ⋯ is tapped (core.ts CtxItem, with headings
// for groups); without it there is no ⋯.
import { esc, menu, nav, type CtxItem } from './core.ts';
import { icon } from './icons.ts';

export interface ObjectHead {
  back: string; backLabel: string; title: string; sub?: string;
  more?: () => CtxItem[]; moreLabel?: string;
}

export const phoneWidth = () => matchMedia('(max-width:700px)').matches;

/** The previous history entry belongs to this app (core.ts stamps every entry it pushes). */
const cameFromApp = () => ((history.state as { akEntry?: number } | null)?.akEntry ?? 1) > 1;

const specs = new WeakMap<HTMLElement, ObjectHead>();
/** The scrolled area holding the header (whichever ancestor really scrolls). */
function scroller(el: HTMLElement): HTMLElement | null {
  for (let a = el.parentElement; a; a = a.parentElement) if (a.scrollTop > 0) return a;
  return null;
}
const collapse = (h: HTMLElement) => h.classList.toggle('min', (scroller(h)?.scrollTop ?? 0) > 24);
let listening = false;

/** Mount or refresh the object header in host. Cheap to call on every redraw. */
export function objectHead(host: HTMLElement, o: ObjectHead): HTMLElement {
  ensureCss();
  let h = host.querySelector<HTMLElement>(':scope > .objhead');
  if (!h) {
    h = document.createElement('header');
    h.className = 'objhead';
    h.innerHTML = `<a class="objback btn" href=""></a><div class="objt"><h2 class="objtitle"></h2><p class="objsub small"></p></div><button type="button" class="objmore" aria-haspopup="menu" aria-expanded="false">${icon('dots')}</button>`;
    host.prepend(h);
    const back = h.querySelector<HTMLAnchorElement>('.objback')!;
    back.addEventListener('click', e => {
      if (e.ctrlKey || e.metaKey || e.shiftKey || e.button) return;
      e.preventDefault(); e.stopPropagation();
      if (cameFromApp()) history.back(); else nav(specs.get(h!)!.back);
    });
    const more = h.querySelector<HTMLButtonElement>('.objmore')!;
    more.addEventListener('click', () => {
      const s = specs.get(h!);
      const items = s?.more?.() ?? [];
      if (items.length) menu(more, items, s?.moreLabel ?? 'Meer', 'end', { sheet: true });
    });
  }
  specs.set(h, o);
  const back = h.querySelector<HTMLAnchorElement>('.objback')!;
  back.setAttribute('href', o.back);
  back.setAttribute('aria-label', 'Terug');
  back.dataset.tip = 'Terug (anders naar ' + o.backLabel + ')';
  if (!back.firstChild) back.innerHTML = icon('back');
  const t = h.querySelector<HTMLElement>('.objtitle')!;
  if (t.textContent !== o.title) t.textContent = o.title;
  const sub = h.querySelector<HTMLElement>('.objsub')!;
  sub.textContent = o.sub ?? ''; sub.hidden = !o.sub;
  const more = h.querySelector<HTMLButtonElement>('.objmore')!;
  more.hidden = !o.more;
  more.setAttribute('aria-label', o.moreLabel ?? 'Meer');
  if (!listening) {
    listening = true;
    // One listener for every page: a scroll anywhere collapses the headers inside the area that scrolled.
    document.addEventListener('scroll', e => {
      const t = e.target;
      if (t instanceof HTMLElement) for (const x of t.querySelectorAll<HTMLElement>('.objhead')) x.classList.toggle('min', t.scrollTop > 24);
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
  return { label: text, lead: svg ?? '', on: pressed === 'true', off: (el as HTMLButtonElement).disabled, run: () => el.click() };
}

let css = false;
function ensureCss() {
  if (css) return; css = true;
  document.head.append(Object.assign(document.createElement('style'), { id: 'objCss', textContent: CSS }));
}
const CSS = `
.objhead{display:none}
@media(max-width:700px){
  body:has(.view.active .objhead) > header.top{display:none}
  .objhead{display:grid;grid-template-columns:44px minmax(0,1fr) 44px;align-items:center;gap:4px;position:sticky;top:0;z-index:7;
    margin:0 0 8px;padding:calc(4px + var(--safe-t,0px)) 2px 4px;background:var(--bg);border-bottom:1px solid var(--line)}
  .objhead .objback,.objhead .objmore{display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;min-height:44px;padding:0;border:0;background:none;border-radius:10px;color:var(--ink)}
  .objhead .objback .ic,.objhead .objmore .ic{width:22px;height:22px}
  .objhead .objmore[hidden]{display:none}
  .objt{min-width:0}
  .objtitle{font-size:17px;line-height:22px;margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .objsub{margin:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;line-height:18px}
  .objhead.min .objsub{display:none}
  .objhead.min{padding-bottom:2px}
}
`;
