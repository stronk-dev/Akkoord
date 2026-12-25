/**
 * Pick a view (UX "Pick a view", COH-5): two shared components, one selected
 * colour, one behaviour. The look lives in web/app.html; this is the behaviour.
 *
 * - Tabs (`.tabs`, or a `role=tablist` drawn as underlined tabs such as `.ptabs`):
 *   the sections of one page. The current one has `.on` and `aria-current="page"`
 *   (links) or `aria-selected="true"` (`role=tab`).
 * - Segmented filter (`.seg`): narrows or arranges one list. The chosen button has
 *   `aria-pressed="true"`, or `aria-selected="true"` inside a `role=tablist`.
 *
 * Both draw the chosen one in the ink colour (an underline or a fill); a red fill
 * is kept for the active mode (Podium). One keyboard behaviour for every tab strip
 * and every tablist: Left and Right move to the neighbour and choose it, Home and
 * End go to the ends, hidden or disabled entries are skipped. A strip with its own
 * key handler (the planner grid, Beheer) keeps it: this listener steps aside when
 * the key was already handled.
 */

const KEYS = ['ArrowLeft', 'ArrowRight', 'Home', 'End'];

/** The index the key moves to among n entries from i, wrapping at the ends; undefined for other keys. */
export function pickStep(key: string, i: number, n: number): number | undefined {
  if (n < 1 || !KEYS.includes(key)) return undefined;
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  const from = i < 0 ? (key === 'ArrowRight' ? -1 : 0) : i;
  return (from + (key === 'ArrowRight' ? 1 : -1) + n) % n;
}

const STRIP = '[role=tablist],nav.tabs';
const ENTRY = ':is([role=tab],a[href],button)';

/** The page a link opens, without the band prefix (/b/{slug}) that links gain on use. */
export const pageOf = (href: string) => href.replace(/^https?:\/\/[^/]+/, '').replace(/^\/b\/[^/?#]+(?=\/|$)/, '') || '/';

function sameEntry(dest: HTMLElement): (x: HTMLElement) => boolean {
  if (dest.id) return x => x.id === dest.id;
  const href = dest.getAttribute('href');
  return href ? x => !!x.getAttribute('href') && pageOf(x.getAttribute('href')!) === pageOf(href) : x => x === dest;
}

const usable = (el: HTMLElement) =>
  !el.hidden && !el.matches(':disabled,[aria-disabled=true]') && el.getClientRects().length > 0;

function onKey(e: KeyboardEvent) {
  if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey || !KEYS.includes(e.key)) return;
  const target = e.target as HTMLElement | null;
  const strip = target?.closest?.<HTMLElement>(STRIP);
  if (!target || !strip) return;
  const own = target.closest<HTMLElement>(ENTRY);
  if (!own || own.closest(STRIP) !== strip) return;
  const tabs = [...strip.querySelectorAll<HTMLElement>(ENTRY)].filter(x => x.closest(STRIP) === strip && usable(x));
  const next = pickStep(e.key, tabs.indexOf(own), tabs.length);
  if (next === undefined) return;
  e.preventDefault();
  const dest = tabs[next];
  if (dest === own) return;
  dest.focus({ preventScroll: true });
  dest.click();
  // A view that redraws its strip on the change (Band, Ik), or opens another view
  // with its own copy of the strip (Agenda → Week), would drop the focus: give it
  // back to the same entry, found by id or by its page (a band path or not).
  const same = sameEntry(dest);
  // The new view may draw after a fetch: look again for a moment.
  for (const ms of [0, 150, 400, 1000, 2000, 3500]) setTimeout(() => {
    const now = document.activeElement as HTMLElement | null;
    if (now && now !== document.body && now.getClientRects().length) return;
    [...document.querySelectorAll<HTMLElement>(`:is(${STRIP}) ${ENTRY}`)].find(x => same(x) && x.getClientRects().length)?.focus({ preventScroll: true });
  }, ms);
}

let ready = false;
/** Install the shared keyboard behaviour once (main.ts start). */
export function initViewPick() {
  if (ready) return;
  ready = true;
  document.addEventListener('keydown', onKey);
}
