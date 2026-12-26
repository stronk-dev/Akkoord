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
// so their own next step decides. Typing in a field does not end it (Q32): the
// person is still where they were, only scroll keeping stops then, so the
// browser may follow the caret.
//
// Always on, whatever caused the redraw (a live event, a poll, a tab coming
// back, a helper that finished): the text field the person is typing in keeps
// its focus and caret when it is drawn anew with the same text (initKeepTyping()).

const WATCH_MS = 8000;

// drawn: content inside it was replaced since the last frame (a redraw may have moved it); otherwise a scroll
// of it is the person's or the page's own (scrollIntoView, a followed leader) and becomes the place to keep.
interface Spot { el: Element; id: string; top: number; bottom: boolean; drawn: boolean }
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
  removeEventListener('keydown', keyed, true);
  removeEventListener('toggle', toggled, true);
  removeEventListener('scroll', scrolled, true);
  watch = null;
}
const USER = ['pointerdown', 'click', 'wheel', 'touchstart'] as const;

interface KeyLike { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; target?: unknown }
interface FieldLike { tagName: string; type?: string; isContentEditable?: boolean; readOnly?: boolean }

const TEXT_TYPES = new Set(['', 'text', 'search', 'email', 'url', 'tel', 'password', 'number']);
/** A field the person types text into: a textarea or a text-like input. */
export function isTextField(el: unknown): boolean {
  const f = el as FieldLike | null;
  if (!f || typeof f.tagName !== 'string') return false;
  const tag = f.tagName.toUpperCase();
  if (tag === 'TEXTAREA') return !f.readOnly;
  return tag === 'INPUT' && TEXT_TYPES.has((f.type ?? '').toLowerCase()) && !f.readOnly;
}

/** A key that only edits the text field it is pressed in: the person keeps typing where they were.
 *  Enter in a one-line field (it may submit), Escape and Tab are a step of their own. */
export function typingKey(e: KeyLike): boolean {
  if (!isTextField(e.target)) return false;
  const k = e.key;
  if (k === 'Escape' || k === 'Tab') return false;
  if (k === 'Enter') return (e.target as FieldLike).tagName.toUpperCase() === 'TEXTAREA' && !e.ctrlKey && !e.metaKey;
  if (e.altKey && k.length > 1) return false;
  return k.length === 1 || /^(Backspace|Delete|Arrow\w+|Home|End|Shift|Control|Alt|Meta|CapsLock|Dead|Process|Unidentified)$/.test(k);
}

// A key during the watch: typing in a field keeps the watch (the field and the open sections stay), but the
// browser now scrolls to follow the caret, so the noted scroll positions are let go. Any other key ends it.
function keyed(e: KeyboardEvent) {
  if (!watch) return;
  if (typingKey(e)) { watch.spots = []; return }
  end();
}

// The person toggles a section during the watch (by keyboard before a key ends it, or by script for them): follow it.
function toggled(e: Event) {
  const d = e.target as HTMLDetailsElement;
  if (!watch || !(d instanceof HTMLDetailsElement) || !d.isConnected) return;
  if (d.open) watch.open.add(detailsKey(d));
}

// A scroll of a kept container that no redraw caused: that is now its place.
function scrolled(e: Event) {
  if (!watch) return;
  const el = e.target === document ? document.scrollingElement : e.target;
  for (const s of watch.spots) if (s.el === el && !s.drawn) { s.top = s.el.scrollTop; s.bottom = s.top > 0 && s.top >= s.el.scrollHeight - s.el.clientHeight - 2 }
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
  if (w.focus && (!a || a === document.body)) { // a text field the keeper below did not take back too, as before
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
      if (!s.drawn) continue; // nothing was drawn anew inside it: its scroll is its own
      s.drawn = false;
      if (s.bottom) continue; // a list kept at its end follows its own end
      if (!s.el.isConnected) { const again = s.id ? document.getElementById(s.id) : null; if (!again) continue; s.el = again } // the list itself drawn anew
      if (Math.abs(s.el.scrollTop - s.top) > 1 && s.el.scrollHeight - s.el.clientHeight >= s.top) s.el.scrollTop = s.top;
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
  const spots = scrollers().map(el => ({ el, id: el.id, top: el.scrollTop, bottom: el.scrollTop > 0 && el.scrollTop >= el.scrollHeight - el.clientHeight - 2, drawn: false }));
  if (!open.size && !focus && !spots.some(s => s.top > 0)) return; // nothing to keep
  const mo = new MutationObserver(recs => {
    const added: Element[] = [];
    let removed = false;
    for (const r of recs) {
      for (const n of r.addedNodes) if (n instanceof Element) added.push(n);
      if (r.removedNodes.length) {
        removed = true;
        for (const s of watch?.spots ?? []) if (s.el === r.target || s.el.contains(r.target)) s.drawn = true;
      }
    }
    if (added.length || removed) restore(added);
  });
  mo.observe(document.body, { childList: true, subtree: true });
  watch = { href: location.href, open, focus, sel, spots, until: Date.now() + WATCH_MS, mo, timer: window.setTimeout(end, WATCH_MS) };
  for (const t of USER) addEventListener(t, end, { capture: true, passive: true });
  addEventListener('keydown', keyed, { capture: true, passive: true });
  addEventListener('toggle', toggled, true);
  addEventListener('scroll', scrolled, { capture: true, passive: true });
}


// ---------- Always on: the field being typed in (Q32) ----------
// A redraw of any cause replaces the text field the person is typing in with an identical one: the focus
// goes to <body>, the phone keyboard closes and the next keys go nowhere. Pages keep the text itself
// (drafts); this gives the field drawn anew the focus and the caret back. Only when it has exactly the
// same text (a send that empties the field, or another song's text, is a different field), only while
// nothing else took the focus, and only within a moment (a page that draws empty first and fills after a
// fetch). A tap elsewhere or a focus on something else lets go.

const KEEP_MS = 2500;

/** How to find a field again after a redraw: a selector (focusKey), else its shape and place under the nearest id. */
export interface FieldKey { sel: string | null; scope: string; shape: string; index: number; count: number }

interface QueryRoot { querySelector(sel: string): unknown; querySelectorAll(sel: string): ArrayLike<unknown> }

/** The field drawn anew for a key: by selector when it names one control, else the same shape at the
 *  same place among as many of them, else the only one of that shape that holds the same text. */
export function findAgain(k: FieldKey, root: QueryRoot, value: string): any {
  if (k.sel) {
    const all = root.querySelectorAll(k.sel);
    if (all.length === 1) return all[0];
    if (all.length > 1) return Array.from(all).find(f => (f as { value?: string }).value === value) ?? null;
  }
  if (!k.shape) return null;
  const all = Array.from(root.querySelectorAll((k.scope ? k.scope + ' ' : '') + k.shape));
  if (all.length === k.count && k.index >= 0) return all[k.index];
  const same = all.filter(f => (f as { value?: string }).value === value);
  return same.length === 1 ? same[0] : null;
}

interface TypedLike extends FieldLike { value: string; selectionStart: number | null; selectionEnd: number | null; selectionDirection?: string | null }

/** Whether `next` is the field the person was typing in (`lost`), drawn anew: same kind, same text. */
export function sameField(lost: TypedLike, next: TypedLike | null | undefined): boolean {
  if (!next || next === lost || !isTextField(next)) return false;
  return next.tagName.toUpperCase() === lost.tagName.toUpperCase() && (next.type ?? '') === (lost.type ?? '') && next.value === lost.value;
}

/** The caret of a field, also after it left the page (a detached field keeps its selection). */
export function caretOf(f: TypedLike): [number, number, string] | null {
  try { return f.selectionStart == null ? null : [f.selectionStart, f.selectionEnd ?? f.selectionStart, f.selectionDirection ?? 'none'] } catch { return null }
}

interface DrawnLike extends TypedLike { defaultValue: string }
/** A redraw drew the field again as the page first drew it, over what the person typed in it: the same
 *  starting text, the new one untouched, the old one changed by the person. Their text goes back.
 *  (Only while they did not send it themselves: no Enter or other step in the field; a send that
 *  empties its field is their own step.) */
export function redrawnBlank(lost: DrawnLike, next: DrawnLike): boolean {
  if (!isTextField(next) || next === lost || next.tagName.toUpperCase() !== lost.tagName.toUpperCase() || (next.type ?? '') !== (lost.type ?? '')) return false;
  return next.defaultValue === lost.defaultValue && next.value === next.defaultValue && lost.value !== lost.defaultValue;
}

// committed: a key in the field that is a step of its own (Enter in a one-line field, Ctrl+Enter, Escape):
// a field drawn empty after it is their own send, not a redraw over their typing. (A send by a tap is a
// click elsewhere, which lets go of the field altogether.)
let typed: { el: HTMLInputElement | HTMLTextAreaElement; key: FieldKey; committed: boolean } | null = null;
let lostAt = 0;

function keyOf(el: Element): FieldKey {
  const sel = focusKey(el);
  let up = el.parentElement;
  while (up && !up.id) up = up.parentElement;
  const scope = up ? '#' + CSS.escape(up.id) : '';
  const cls = [...el.classList].filter(c => !/^(on|is-|active|open|focus)/.test(c)).map(c => '.' + CSS.escape(c)).join('');
  const type = el.getAttribute('type');
  const shape = el.tagName.toLowerCase() + cls + (type ? `[type="${attr(type)}"]` : '');
  const all = [...(up ?? document).querySelectorAll(shape)];
  return { sel, scope, shape, index: all.indexOf(el), count: all.length };
}

function restoreTyped() {
  const t = typed;
  if (!t) return;
  const a = document.activeElement;
  if (a === t.el) { lostAt = 0; return }
  if (a && a !== document.body && a !== document.documentElement) { typed = null; lostAt = 0; return } // something else has it now
  if (!lostAt) lostAt = Date.now();
  if (Date.now() - lostAt > KEEP_MS) { typed = null; lostAt = 0; return }
  // The field itself put back (a page that keeps a half-typed form moves it into its new draw), else its copy.
  const next = (t.el.isConnected ? t.el : findAgain(t.key, document, t.el.value)) as HTMLInputElement | HTMLTextAreaElement | null;
  if (!next || !next.getClientRects().length || next.disabled) return; // maybe in the next draw
  const same = next === t.el || sameField(t.el, next);
  const retype = !same && !t.committed && redrawnBlank(t.el, next);
  if (!same && !retype) return;
  const caret = caretOf(t.el);
  if (retype) { next.value = t.el.value; next.dispatchEvent(new Event('input', { bubbles: true })) } // the page follows the text as if typed
  next.focus({ preventScroll: true });
  if (caret) try { next.setSelectionRange(caret[0], caret[1], caret[2] as 'forward' | 'backward' | 'none') } catch { /* a number field has no caret */ }
  typed = { el: next, key: t.key, committed: false };
  lostAt = 0;
}

let keeping = false;
/** Start the always-on keeper (once, at boot). */
export function initKeepTyping() {
  if (keeping || typeof MutationObserver !== 'function' || typeof document === 'undefined') return;
  keeping = true;
  addEventListener('keydown', e => { if (typed && e.target === typed.el && !typingKey(e)) typed.committed = true }, true);
  addEventListener('focusin', e => {
    const el = e.target as Element;
    if (typed && el === typed.el) return;
    typed = isTextField(el) ? { el: el as HTMLInputElement | HTMLTextAreaElement, key: keyOf(el), committed: false } : null;
    lostAt = 0;
  }, true);
  // The field left while it stays on the page (the page's own blur(), closing the phone keyboard after a
  // save): let go.
  addEventListener('focusout', e => {
    const el = e.target;
    if (!typed || el !== typed.el) return;
    // After the observer's turn: a focusout fired by a removal (the field taken out and put back in the same
    // task) has been answered by then, with the focus back on the field.
    setTimeout(() => { if (typed?.el === el && typed.el.isConnected && document.activeElement !== el && !lostAt) typed = null });
  }, true);
  // A tap elsewhere is the person's own next step (also where a tap moves no focus, as on Safari); a scroll is not.
  addEventListener('click', e => { if (typed && !(e.target instanceof Node && typed.el.contains(e.target))) { typed = null; lostAt = 0 } }, true);
  new MutationObserver(recs => {
    const t = typed;
    if (!t || document.activeElement === t.el) return;
    // Only a field that left the page (or went with what held it) is the redraw's doing: a field the
    // person left themselves stays left.
    let gone = !t.el.isConnected || !!lostAt;
    // Moved counts too: a page that keeps a half-typed form takes it out and puts it into its new draw.
    for (let i = 0; !gone && i < recs.length; i++) for (const n of [...recs[i].removedNodes, ...recs[i].addedNodes]) if (n === t.el || n.contains(t.el)) { gone = true; break }
    if (gone) restoreTyped();
  }).observe(document.body, { childList: true, subtree: true });
}
