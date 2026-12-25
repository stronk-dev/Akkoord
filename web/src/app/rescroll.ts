// iPad Safari's stale scroller (M72). WebKit can keep an overflow pane's touch
// scroller at its old size after the pane's content is swapped or grows, so a
// finger moves the list a few pixels and stops until a pinch forces a new
// layout (WebKit bugs 158342 and 226195). Turning the pane's overflow off and
// on again after the swap makes WebKit build the scroller anew; nothing on the
// screen changes and the scroll position stays.
//
// On a touch screen only: every list pane in main is watched, and one nudge
// follows each batch of content changes, never while a finger or a fling is
// moving that pane.

export const PANES = '.slist,.setl,.rl-body,.recm,.tkside,.tkmain';

/** The element parts nudge touches, so a test can hand it a plain object. */
export interface Pane { style: { overflowY: string }; readonly offsetHeight: number; scrollTop: number }

/** Overflow off, one layout, the pane's own style back, the scroll position back. */
export function nudge(el: Pane): void {
  const top = el.scrollTop, before = el.style.overflowY;
  el.style.overflowY = 'hidden';
  void el.offsetHeight;
  el.style.overflowY = before;
  if (el.scrollTop !== top) el.scrollTop = top;
}

const coarse = () => typeof matchMedia === 'function' && matchMedia('(pointer:coarse)').matches;
const watched = new WeakSet<Element>(), pending = new WeakSet<Element>(), lastScroll = new WeakMap<Element, number>();
let touching = false;

/** Busy: a finger is down or the pane scrolled in the last 250 ms (a fling). */
const busy = (el: Element) => touching || performance.now() - (lastScroll.get(el) ?? -1e9) < 250;

function schedule(el: HTMLElement) {
  if (pending.has(el)) return;
  pending.add(el);
  const run = () => {
    if (!el.isConnected) { pending.delete(el); return }
    if (busy(el)) { setTimeout(run, 200); return }
    pending.delete(el);
    nudge(el);
  };
  requestAnimationFrame(run);
}

function watch(el: HTMLElement) {
  if (watched.has(el)) return;
  watched.add(el);
  new MutationObserver(() => schedule(el)).observe(el, { childList: true, subtree: true });
  el.addEventListener('scroll', () => lastScroll.set(el, performance.now()), { passive: true });
  schedule(el);
}

/** Watch every list pane that appears in main (touch screens only). */
export function initRescroll(root: HTMLElement | null = document.querySelector('main')) {
  if (!root || !coarse()) return;
  addEventListener('touchstart', () => { touching = true }, { capture: true, passive: true });
  const up = () => { touching = false };
  addEventListener('touchend', up, { capture: true, passive: true });
  addEventListener('touchcancel', up, { capture: true, passive: true });
  const scan = (n: Node) => {
    if (!(n instanceof HTMLElement)) return;
    if (n.matches(PANES)) watch(n);
    n.querySelectorAll<HTMLElement>(PANES).forEach(watch);
  };
  scan(root);
  new MutationObserver(ms => { for (const m of ms) m.addedNodes.forEach(scan) }).observe(root, { childList: true, subtree: true });
}
