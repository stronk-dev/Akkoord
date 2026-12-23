// A live event from a bandmate redraws parts of the open page (lists, panes,
// the inspector). What the person opened, focused or scrolled to must survive
// that redraw (S36): an open <details> that is drawn anew opens again, the
// focus returns to the same control, and the scroll position stays.
//
// keepThroughLive() is called by live.ts before the page's live handlers run.
// It notes the state and watches the document for a few seconds (handlers
// fetch first, some wait). Restoring applies only to nodes that were drawn
// anew, so a section the person closes themselves stays closed; any tap,
// click (also one from assistive technology, which fires no pointer event),
// key or wheel by the person ends the watch, and so does leaving the page,
// so their own next step decides.

const WATCH_MS = 8000;

interface Spot { el: Element; top: number; bottom: boolean }
interface Watch {
  href: string;
  open: Set<string>;
  focus: string | null;
  sel: [number, number] | null;
  spots: Spot[];
  until: number;
  mo: MutationObserver;
  timer: number;
}
let watch: Watch | null = null;

/** A stable name for a details element: its id, else the nearest id above it and its summary. */
export function detailsKey(d: Element): string {
  if (d.id) return '#' + d.id;
  const own = (d as HTMLElement).dataset?.details ?? d.getAttribute('data-key');
  let up = d.parentElement;
  while (up && !up.id) up = up.parentElement;
  const sum = d.querySelector(':scope>summary')?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 80) ?? '';
  return `${up ? '#' + up.id : ''}>${own ?? ''}|${sum}`;
}

const attr = (v: string) => v.replace(/["\\]/g, '\\$&');

/** A selector that finds the same control after a redraw, or null. */
export function focusKey(el: Element | null): string | null {
  if (!el || el === document.body || el === document.documentElement) return null;
  if (el.id) return '#' + CSS.escape(el.id);
  let up = el.parentElement;
  while (up && !up.id) up = up.parentElement;
  const scope = up ? '#' + CSS.escape(up.id) + ' ' : '';
  const tag = el.tagName.toLowerCase();
  const name = el.getAttribute('name');
  if (name) return `${scope}${tag}[name="${attr(name)}"]${el.getAttribute('value') ? `[value="${attr(el.getAttribute('value')!)}"]` : ''}`;
  for (const a of el.getAttributeNames()) if (a.startsWith('data-') && a !== 'data-tip' && el.getAttribute(a)) return `${scope}${tag}[${a}="${attr(el.getAttribute(a)!)}"]`;
  if (el.getAttribute('href')) return `${scope}${tag}[href="${attr(el.getAttribute('href')!)}"]`;
  return null;
}

/** The scroll containers that hold the open page: the active views, the inspector and the document. */
function scrollers(): Element[] {
  const out: Element[] = [];
  for (const el of document.querySelectorAll('.view.active, #inspB')) if (el.scrollHeight > el.clientHeight + 1) out.push(el);
  if (document.scrollingElement) out.push(document.scrollingElement);
  return out;
}

function end() {
  if (!watch) return;
  watch.mo.disconnect();
  clearTimeout(watch.timer);
  for (const t of USER) removeEventListener(t, end, true);
  removeEventListener('toggle', toggled, true);
  watch = null;
}
const USER = ['pointerdown', 'click', 'keydown', 'wheel', 'touchstart'] as const;

// The person toggles a section during the watch (by keyboard before a key ends it, or by script for them): follow it.
function toggled(e: Event) {
  const d = e.target as HTMLDetailsElement;
  if (!watch || !(d instanceof HTMLDetailsElement) || !d.isConnected) return;
  if (d.open) watch.open.add(detailsKey(d));
}

function restore(added: Element[]) {
  const w = watch;
  if (!w) return;
  if (location.href !== w.href) { end(); return } // another page: its own scroll and focus
  for (const n of added) {
    const list = n.matches('details') ? [n, ...n.querySelectorAll('details')] : [...n.querySelectorAll('details')];
    for (const d of list as HTMLDetailsElement[]) if (!d.open && w.open.has(detailsKey(d))) d.open = true;
  }
  const a = document.activeElement;
  if (w.focus && (!a || a === document.body)) {
    const el = document.querySelector<HTMLElement>(w.focus);
    if (el && el.offsetParent !== null) {
      el.focus({ preventScroll: true });
      if (w.sel && (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) try { el.setSelectionRange(w.sel[0], w.sel[1]) } catch { /* not a text field */ }
    }
  }
  requestAnimationFrame(() => {
    if (watch !== w) return;
    if (location.href !== w.href) { end(); return }
    for (const s of w.spots) {
      if (!s.el.isConnected || s.bottom) continue; // a list kept at its end follows its own end
      if (Math.abs(s.el.scrollTop - s.top) > 1) s.el.scrollTop = s.top;
    }
  });
}

/** Note what is open, focused and scrolled, and keep it through the redraws that follow. */
export function keepThroughLive() {
  if (typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
  if (watch) { // already watching: the first note is the person's state, extend the watch
    watch.until = Date.now() + WATCH_MS;
    clearTimeout(watch.timer);
    watch.timer = window.setTimeout(end, WATCH_MS);
    return;
  }
  const open = new Set([...document.querySelectorAll<HTMLDetailsElement>('details[open]')].map(detailsKey));
  const a = document.activeElement;
  const focus = focusKey(a);
  const sel = a instanceof HTMLInputElement || a instanceof HTMLTextAreaElement ? (() => { try { return a.selectionStart === null ? null : [a.selectionStart, a.selectionEnd ?? a.selectionStart] as [number, number] } catch { return null } })() : null;
  const spots = scrollers().map(el => ({ el, top: el.scrollTop, bottom: el.scrollTop > 0 && el.scrollTop >= el.scrollHeight - el.clientHeight - 2 }));
  if (!open.size && !focus && !spots.some(s => s.top > 0)) return; // nothing to keep
  const mo = new MutationObserver(recs => {
    const added: Element[] = [];
    let removed = false;
    for (const r of recs) {
      for (const n of r.addedNodes) if (n instanceof Element) added.push(n);
      if (r.removedNodes.length) removed = true;
    }
    if (added.length || removed) restore(added);
  });
  mo.observe(document.body, { childList: true, subtree: true });
  watch = { href: location.href, open, focus, sel, spots, until: Date.now() + WATCH_MS, mo, timer: window.setTimeout(end, WATCH_MS) };
  for (const t of USER) addEventListener(t, end, { capture: true, passive: true });
  addEventListener('toggle', toggled, true);
}
