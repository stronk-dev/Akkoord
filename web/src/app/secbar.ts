// The section panel (UX §4ai, P53): what a tap on a section header opens.
// One panel for one section: its name (and comment) as the title, the four
// things a player does with a section as tiles (Kanttekening, Werklijst,
// Oefenen, Grepen), then the rest in small labelled groups. It never covers the
// section it is about: at 1440 it stands beside the page or above or below the
// section; on a phone it is a bottom sheet, the section scrolled up above it
// (or a top sheet when the section cannot move). The section is lit while it
// is open. A long press or right click still gives the full menu, built from
// the same groups (secMenu).

import { esc, menu, type CtxItem } from './core.ts';
import { icon } from './icons.ts';

/** A menu item that may also be a tile in the panel (`top`: its short tile label). */
export type SecItem = Exclude<CtxItem, '-'> & {
  top?: string;
  /** A personal hint loaded only for a visible tile, never for the shared sheet. */
  privateHint?: () => Promise<string | undefined>;
};
export interface SecModel {
  /** The section's name, and the comment after its header. */
  name: string;
  remark?: string;
  /** Its kanttekening, if it has one (shown under the title). */
  note?: string;
  /** Groups in menu order; the first has no heading (the kanttekening). */
  groups: { label: string; items: SecItem[] }[];
  /** Rename the section and set its comment; absent when the text is locked. */
  rename?: (name: string, remark: string) => void;
}

/** The full menu: a heading with the name, then each group (P50's order). */
export function secMenu(m: SecModel): CtxItem[] {
  const out: CtxItem[] = [{ label: m.name }];
  m.groups.forEach((g, i) => {
    if (!g.items.length) return;
    if (i > 0) out.push('-', { label: g.label });
    out.push(...g.items);
  });
  return out;
}

const CSS = `
#secBar{position:fixed;z-index:62;width:min(364px,calc(100vw - 16px));max-height:calc(var(--safe-h,100dvh) - 16px);overflow:auto;display:grid;gap:10px;padding:12px;border-radius:14px;background:var(--card);color:var(--ink);border:1px solid var(--line);box-shadow:0 10px 34px rgba(0,0,0,.24);font:14px/1.35 Inter,system-ui,sans-serif}
#secBar[hidden]{display:none}
#secBar:focus{outline:none}
#secBar .sb-h{display:flex;align-items:flex-start;gap:8px}
#secBar .sb-t{flex:1;min-width:0}
#secBar .sb-n{font:700 18px/1.2 Archivo,Inter,system-ui,sans-serif;overflow-wrap:anywhere}
#secBar .sb-nm{border-radius:6px;outline:none;padding:0 2px;margin:0 -2px;cursor:text}
#secBar .sb-nm:hover{background:color-mix(in srgb,var(--acc) 10%,transparent)}
#secBar .sb-nm:focus{background:var(--bg);box-shadow:0 0 0 2px var(--acc)}
#secBar .sb-rm{font-style:italic;color:var(--mut);font-weight:400;font-size:14px;margin-left:6px}
#secBar .sb-k{display:flex;align-items:center;gap:5px;margin-top:4px;color:#2f5fa7;font-size:13px}
#secBar .sb-k svg{width:14px;height:14px;flex:none}
#secBar .sb-h>button{flex:none}
#secBar .sb-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(68px,1fr));gap:6px}
#secBar .sb-tile{display:grid;justify-items:center;align-content:center;gap:5px;min-height:64px;padding:8px 4px;border-radius:11px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:600 12px/1.15 Inter,system-ui,sans-serif;text-align:center;cursor:pointer;overflow-wrap:anywhere}
#secBar .sb-tile:has(.sb-private){grid-template-columns:minmax(0,1fr)}
#secBar .sb-private{display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:2;overflow:hidden;font:400 12px/1.2 Inter,system-ui,sans-serif;color:var(--mut);overflow-wrap:anywhere;max-width:100%}
#secBar .sb-tile svg{width:20px;height:20px;color:var(--accent-text)}
#secBar .sb-tile:hover:not([disabled]),#secBar .sb-tile:focus-visible{border-color:var(--acc)}
#secBar .sb-tile[disabled]{opacity:.5;cursor:default}
#secBar .sb-g{display:grid;gap:5px}
#secBar .sb-gh{font-size:11.5px;font-weight:650;color:var(--mut);text-transform:none}
#secBar .sb-chips{display:flex;flex-wrap:wrap;gap:5px}
#secBar .sb-chip{display:inline-flex;align-items:center;gap:5px;min-height:32px;padding:4px 10px;border-radius:16px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font:500 13px/1.2 Inter,system-ui,sans-serif;cursor:pointer;text-align:left}
#secBar .sb-chip svg{width:15px;height:15px;flex:none;color:var(--mut)}
#secBar .sb-chip:hover:not([disabled]){border-color:var(--acc)}
#secBar .sb-chip.danger{color:var(--action)}
#secBar .sb-chip[disabled]{opacity:.5;cursor:default}
#secBar .sb-why{margin:0;color:var(--mut);font-size:12.5px}
#secBar form{display:grid;gap:6px}
#secBar form label{display:grid;gap:2px;font-size:12px;color:var(--mut)}
#secBar form input{min-height:38px;font-size:15px}
#secBar form .sb-fa{display:flex;gap:6px;justify-content:flex-end}
#pages .ak-ssel{background:color-mix(in srgb,var(--acc) 7%,transparent);box-shadow:-6px 0 0 color-mix(in srgb,var(--acc) 7%,transparent),inset 3px 0 0 var(--acc);border-radius:4px}
#pages .ak-ssel .ak-sh{color:var(--accent-text)}
@media(max-width:700px){
  #secBar.sheet{left:var(--safe-l,0px)!important;right:var(--safe-r,0px);width:auto;max-height:min(62dvh,calc(var(--safe-h,100dvh) - 48px));border-radius:16px 16px 0 0;border-bottom:0;padding:12px 12px calc(14px + var(--safe-end,0px));box-shadow:0 -8px 30px rgba(0,0,0,.25)}
  #secBar.sheet.bottom{top:auto!important;bottom:0}
  #secBar.sheet.top{bottom:auto;top:var(--safe-y,0px)!important;border-radius:0 0 16px 16px;border-top:0;border-bottom:1px solid var(--line)}
  #secBar .sb-tile{min-height:68px;font-size:13px}
  #secBar .sb-chip{min-height:38px;font-size:14px}
}
@media print{#secBar{display:none}}
`;

let bar: HTMLDivElement | null = null;
let shut: (() => void) | null = null;
let lastClose = { key: '', t: 0 };

export const secBarOpen = () => !!bar && !bar.hidden;
export function closeSecBar() { shut?.() }
/** Whether a tap on the header with this key just closed its panel (the tap toggles it). */
export const secBarJustClosed = (key: string) => lastClose.key === key && Date.now() - lastClose.t < 600;

const scroller = (el: HTMLElement): HTMLElement | null => {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const o = getComputedStyle(p).overflowY;
    if ((o === 'auto' || o === 'scroll') && p.scrollHeight > p.clientHeight + 1) return p;
  }
  return null;
};

/**
 * Open the panel for a section. `find` returns the section's element on the
 * sheet now (the sheet redraws after every edit); `key` names the header for
 * the toggle; `rect`, from the text editor, is the area of the section's rows
 * there (the panel keeps clear of that instead). Closes any open panel first.
 */
export function openSecBar(m: SecModel, find: () => HTMLElement | null, key: string, rect?: () => DOMRect | null) {
  shut?.();
  if (!document.getElementById('secBarCss')) { const s = document.createElement('style'); s.id = 'secBarCss'; s.textContent = CSS; document.head.append(s) }
  if (!bar) { bar = document.createElement('div'); bar.id = 'secBar'; bar.setAttribute('role', 'dialog'); bar.hidden = true; document.body.append(bar) }
  const b = bar, back = document.activeElement as HTMLElement | null;
  b.setAttribute('aria-label', `Sectie ${m.name}`);
  const items: SecItem[] = [];
  const btn = (it: SecItem, cls: string, label: string) => {
    items.push(it);
    return `<button type="button" class="${cls}${it.danger ? ' danger' : ''}" data-si="${items.length - 1}"${it.off ? ' disabled' : ''}${it.hint ? ` data-tip="${esc(it.hint)}" aria-description="${esc(it.hint)}"` : ''}${it.sub ? ' aria-haspopup="menu"' : ''}>${it.icon ? icon(it.icon) : ''}<span>${esc(label)}</span>${it.sub ? icon('down') : ''}</button>`;
  };
  // The name is the title, and it edits in place (a tap, type, Enter): the pencil also opens the comment.
  const head = () => `<div class="sb-h"><div class="sb-t"><div class="sb-n">${m.rename ? `<span class="sb-nm" contenteditable="plaintext-only" role="textbox" aria-label="Naam van de sectie" spellcheck="false" data-tip="Tik om de naam te wijzigen">${esc(m.name)}</span>` : esc(m.name)}${m.remark ? `<span class="sb-rm">${esc(m.remark)}</span>` : ''}</div>
      ${m.note ? `<div class="sb-k">${icon('pencil')}<span>${esc(m.note)}</span></div>` : ''}</div>
      ${m.rename ? `<button type="button" class="sm" data-sb="name" data-tip="Naam en opmerking van deze sectie wijzigen" aria-label="Naam en opmerking wijzigen">${icon('pencil')}</button>` : ''}
      <button type="button" class="sm" data-sb="x" aria-label="Sluiten">${icon('x')}</button></div>`;
  const draw = () => {
    items.length = 0;
    const tops = m.groups.flatMap(g => g.items.filter(i => i.top));
    const why = tops.find(t => t.off && t.hint)?.hint;
    b.innerHTML = head()
      + (tops.length ? `<div class="sb-tiles">${tops.map(t => btn(t, 'sb-tile', t.top!)).join('')}</div>` : '')
      + (why ? `<p class="sb-why">${esc(why)}</p>` : '')
      + m.groups.map(g => {
        const rest = g.items.filter(i => !i.top);
        return rest.length ? `<div class="sb-g">${g.label ? `<div class="sb-gh">${esc(g.label)}</div>` : ''}<div class="sb-chips">${rest.map(i => btn(i, 'sb-chip', i.label)).join('')}</div></div>` : '';
      }).join('');
    for (const tile of b.querySelectorAll<HTMLButtonElement>('.sb-tile[data-si]')) {
      const lookup = items[+tile.dataset.si!].privateHint;
      if (!lookup) continue;
      tile.setAttribute('aria-busy', 'true');
      void lookup().then(note => {
        tile.removeAttribute('aria-busy');
        // A later tap may have replaced this panel while the request ran.
        if (!tile.isConnected || b.hidden || !note) return;
        tile.dataset.tip = note;
        tile.setAttribute('aria-description', note);
        const hint = document.createElement('small');
        hint.className = 'sb-private';
        hint.setAttribute('aria-hidden', 'true');
        hint.textContent = note;
        tile.append(hint);
        place();
      });
    }
    const nm = b.querySelector<HTMLElement>('.sb-nm');
    if (nm) {
      let done = false;
      const commit = () => {
        if (done || !nm.isConnected) return;
        const n = (nm.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 50);
        if (!n) { nm.textContent = m.name; return }
        if (n !== m.name) { done = true; close(); m.rename?.(n, m.remark ?? '') }
      };
      nm.onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); commit() } };
      nm.onblur = commit;
    }
  };
  const nameForm = () => {
    b.querySelector('.sb-h')!.outerHTML = `<form class="sb-f" data-sb-form><div class="sb-n">${esc(m.name)}</div>
      <label>Naam<input name="n" maxlength="50" autocomplete="off" required value="${esc(m.name)}"></label>
      <label>Opmerking achter de kop<input name="r" maxlength="80" autocomplete="off" placeholder="Bv. fuzz aan" value="${esc(m.remark ?? '')}"></label>
      <div class="sb-fa"><button type="button" data-sb="cancel">Annuleren</button><button class="pri">Bewaren</button></div></form>`;
    const i = b.querySelector<HTMLInputElement>('input[name=n]')!; i.focus(); i.select();
    place();
  };

  // Placement: never over the section.
  const place = () => {
    const sec = find(), area = rect?.() ?? (sec?.getClientRects().length ? sec.getBoundingClientRect() : null);
    if (!area) { close(); return }
    const phone = matchMedia('(max-width:700px)').matches;
    b.classList.toggle('sheet', phone);
    b.style.left = b.style.top = b.style.maxHeight = '';
    if (phone) {
      b.classList.add('bottom'); b.classList.remove('top'); b.style.maxHeight = '';
      const h = b.offsetHeight;
      let r = area;
      const head = (q: DOMRect) => q.top + Math.min(q.height, 120); // the header and its first lines
      if (!rect && sec && (r.top < 56 || head(r) > innerHeight - h - 8)) {
        const sc = scroller(sec), doc = document.scrollingElement as HTMLElement | null;
        if (sc) sc.scrollBy({ top: r.top - Math.max(56, sc.getBoundingClientRect().top + 8) });
        else doc?.scrollBy({ top: r.top - 56 });
        r = sec.getBoundingClientRect();
      }
      // Below the section's start when it fits there (scrolling inside when it must), else from the top.
      const below = innerHeight - head(r) - 8, above = r.top - 8, need = Math.min(h, 260);
      if (below >= need || below >= above) { if (h > below) b.style.maxHeight = `${Math.max(200, Math.floor(below))}px` }
      else { b.classList.remove('bottom'); b.classList.add('top'); if (h > above) b.style.maxHeight = `${Math.max(200, Math.floor(above))}px` }
      return;
    }
    b.classList.remove('bottom', 'top');
    const w = b.offsetWidth, h = b.offsetHeight, r = area;
    const box = (!rect && sec?.closest('#pages') || document.body).getBoundingClientRect();
    const page = (!rect && sec?.closest('.ak-page') || null)?.getBoundingClientRect();
    const minX = Math.max(8, box.left + 4), maxX = Math.min(innerWidth - 8, box.right - 4) - w;
    const y0 = Math.min(Math.max(8, r.top), innerHeight - h - 8);
    let x: number, y = y0;
    if (page && page.right + 12 <= maxX) x = page.right + 12;
    else if (page && page.left - 12 - w >= minX) x = page.left - 12 - w;
    else {
      x = Math.min(Math.max(minX, r.left), Math.max(minX, maxX));
      if (r.bottom + 8 + h <= innerHeight - 8) y = r.bottom + 8;
      else if (r.top - 8 - h >= 8) y = r.top - 8 - h;
      else if (r.right + 12 <= maxX) x = r.right + 12;
      else if (r.left - w - 12 >= minX) x = r.left - w - 12;
      else {
        // A wide section can leave no room on either side. Use the
        // larger vertical gap and let the panel scroll within it.
        const above = r.top - 16, below = innerHeight - r.bottom - 16;
        const room = Math.max(above, below);
        if (room >= 120) {
          b.style.maxHeight = Math.floor(room) + 'px';
          y = above >= below ? 8 : r.bottom + 8;
        } else x = Math.max(minX, maxX);
      }
    }
    b.style.left = `${Math.round(x)}px`; b.style.top = `${Math.round(y)}px`;
  };
  const lit = () => {
    document.querySelectorAll('#pages .ak-ssel').forEach(e => e.classList.remove('ak-ssel'));
    find()?.classList.add('ak-ssel');
  };

  b.onclick = e => {
    const t = e.target as HTMLElement, a = t.closest<HTMLElement>('[data-sb]')?.dataset.sb;
    if (a === 'x') { close(true); return }
    if (a === 'name') { nameForm(); return }
    if (a === 'cancel') { draw(); place(); b.querySelector<HTMLButtonElement>('[data-sb=name]')?.focus(); return }
    const el = t.closest<HTMLButtonElement>('[data-si]');
    if (!el || el.disabled) return;
    const it = items[+el.dataset.si!];
    if (it.sub) { menu(el, it.sub, it.label); return }
    close(); it.run?.();
  };
  b.onsubmit = e => {
    e.preventDefault();
    const f = e.target as HTMLFormElement, n = (f.elements.namedItem('n') as HTMLInputElement).value.trim(), r = (f.elements.namedItem('r') as HTMLInputElement).value.trim();
    if (!n) return;
    close(); if (n !== m.name || r !== (m.remark ?? '')) m.rename?.(n, r);
  };
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('.ctx,dialog[open]')) { e.preventDefault(); close(true) } };
  const onDown = (e: PointerEvent) => {
    const t = e.target as Node;
    if (b.contains(t) || (t as HTMLElement).closest?.('.ctx')) return;
    const hd = (t as HTMLElement).closest?.('#pages .ak-sh[data-hr]');
    if ((hd && find()?.contains(hd)) || (rect && (t as HTMLElement).closest?.('textarea'))) lastClose = { key, t: Date.now() };
    close();
  };
  let raf = 0;
  const again = () => { cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { if (!rect && !find()) { close(); return } lit(); place() }) };
  const onScroll = (e: Event) => { if (!b.contains(e.target as Node) && !matchMedia('(max-width:700px)').matches) again() };
  const obs = new MutationObserver(again);
  const close = (focusBack = false) => {
    if (b.hidden) return;
    b.hidden = true; b.innerHTML = ''; shut = null;
    cancelAnimationFrame(raf); obs.disconnect();
    document.querySelectorAll('#pages .ak-ssel').forEach(e => e.classList.remove('ak-ssel'));
    removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true);
    removeEventListener('resize', again); removeEventListener('scroll', onScroll, true);
    if (focusBack) back?.focus?.({ preventScroll: true });
  };
  draw(); b.hidden = false; lit(); place();
  shut = () => close();
  const pages = document.getElementById('pages');
  if (pages) obs.observe(pages, { childList: true, subtree: true });
  addEventListener('keydown', onKey, true);
  addEventListener('resize', again); addEventListener('scroll', onScroll, true);
  setTimeout(() => { if (!b.hidden) document.addEventListener('pointerdown', onDown, true) });
  // From the sheet the panel takes the focus (Tab reaches the tiles, Esc goes back); in the text editor the caret stays.
  if (!rect) { b.tabIndex = -1; b.focus({ preventScroll: true }) }
}
