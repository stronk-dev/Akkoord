// Gereedschap: the tool palette of the text editor (docs/AANVULLEN.md §5.3,
// A5). Five tools sit next to the Aanvullen icon: Maatstrepen hier (M),
// Wissen (W), Transponeren hier (P), Uitlijnen (U) and Tab invoegen (B, A10:
// a staff under the tapped row, empty, from the grips or pasted, opened in the
// tab editor). Pick one, then tap a
// line or a section header (or drag over lines): the result opens as a
// proposal for that spot only, with Overnemen and Laten; nothing is saved
// before Overnemen. A tool stays active until Esc, a second tap on it or
// another tool. On a phone the palette docks at the bottom of the editor,
// within thumb reach; at a desk it sits in the toolbar and the options line
// under it says what the active tool does.

import { esc } from './core.ts';
import { icon } from './icons.ts';
import { TOOL_NAME, type EraseWhat, type ToolId } from '../song/tools.ts';
import type { TabStart } from '../song/tabinsert.ts';
import { fmtSteps } from '../song/chord.ts';

export interface ToolHost {
  /** Run a tool on a row of the editor's text, or the rows [row, end). */
  apply(tool: ToolId, row: number, end: number | undefined, o: ToolOptions): void;
  /** The editor's selected rows, or null. */
  selection(): [number, number] | null;
  /** The editor switches to tool taps (no typing, no dragging) or back. */
  mode(on: boolean): void;
  /** Esc with a tool's own review open: leave it (nothing is saved). */
  leave(): void;
}

/** The options line's choices: what Wissen takes, how far Transponeren goes, how a tab starts (and the pasted staff). */
export interface ToolOptions { erase: EraseWhat; semis: number; tab: TabStart; paste: string }

export interface ToolsCtl {
  active(): ToolId | null;
  /** Run the active tool on a row (a tap outside the editor's text: the sheet, the review). False when no tool is active. */
  tap(row: number, end?: number): boolean;
  /** A short line under the palette ("Zang krijgt geen maatstrepen."). */
  say(msg: string): void;
  off(): void;
}

const ORDER: ToolId[] = ['bars', 'erase', 'transpose', 'align', 'tab'];
const KEY: Record<ToolId, string> = { bars: 'M', erase: 'W', transpose: 'P', align: 'U', tab: 'B' };
const ICON: Record<ToolId, string> = { bars: 'bars', erase: 'eraser', transpose: 'key', align: 'align', tab: 'hash' };
const TIP: Record<ToolId, string> = {
  bars: 'Maatstrepen hier: tik een akkoordregel of sectiekop. De maten komen uit Tempo, Maat en de tijden in de tekst; zang krijgt geen maatstrepen.',
  erase: 'Wissen: akkoorden of maatstrepen weghalen op één plek. De tekst blijft altijd staan.',
  transpose: 'Transponeren hier: alleen het deel dat je tikt hoger of lager, de rest en de toonsoort blijven.',
  align: 'Uitlijnen: akkoorden op de juiste lettergreep zetten in de regel die je tikt.',
  tab: 'Tab invoegen: een tabbalk onder de akkoordregel die je tikt, met een maat per maatstreep. Leeg, uit de grepen van de band of geplakt; je vult hem in de tab-editor.',
};
const HINT: Record<ToolId, string> = {
  bars: 'Tik een akkoordregel of sectiekop.',
  erase: 'Tik een regel of sectiekop. De tekst blijft staan.',
  transpose: 'Tik een regel of sectiekop.',
  align: 'Tik een regel met tekst.',
  tab: 'Tik een akkoordregel of sectiekop. Een bestaande tab tik je aan om te bewerken.',
};
const TAB_START: [TabStart, string][] = [['empty', 'Leeg'], ['grips', 'Uit de grepen'], ['paste', 'Plakken']];
const PHONE = '(max-width:700px)';

export function initTools(host: ToolHost): ToolsCtl {
  let tool: ToolId | null = null, erase: EraseWhat = 'chords', semis = 1, msg = '', tab: TabStart = 'empty', paste = '';
  const pal = document.createElement('div');
  pal.id = 'toolPal';
  pal.className = 'toolpal';
  pal.setAttribute('role', 'toolbar');
  pal.setAttribute('aria-label', 'Gereedschap: één plek op het blad verbeteren');
  pal.innerHTML = `<span class="tph" data-tip="Gereedschap: één plek op het blad verbeteren. Kies een gereedschap en tik een regel of sectiekop; je ziet eerst het voorstel, niets wordt bewaard tot Overnemen.">${icon('brush')}<span class="tpn">Gereedschap</span></span>` +
    ORDER.map(t => `<button type="button" data-tool="${t}" aria-pressed="false" aria-label="${TOOL_NAME[t]} (${KEY[t]})" data-tip="${esc(TIP[t])} Toets ${KEY[t]}.">${icon(ICON[t])}<span class="tpl">${TOOL_NAME[t]}</span></button>`).join('');
  const opt = document.createElement('div');
  opt.id = 'toolOpt';
  opt.className = 'toolopt';
  opt.hidden = true;
  const dock = document.createElement('div');
  dock.id = 'toolDock';
  dock.className = 'tooldock';

  // On a short phone screen the dock would leave too little room to type: it folds
  // behind one brush button in the toolbar (CSS), and opens while a tool is on.
  const unfold = document.createElement('button');
  unfold.type = 'button';
  unfold.id = 'toolUnfold';
  unfold.className = 'sm';
  unfold.setAttribute('aria-expanded', 'false');
  unfold.setAttribute('aria-label', 'Gereedschap');
  unfold.dataset.tip = 'Gereedschap: één plek op het blad verbeteren';
  unfold.innerHTML = icon('brush');
  unfold.addEventListener('mousedown', e => e.preventDefault());
  unfold.addEventListener('click', () => { const open = !dock.classList.contains('open'); dock.classList.toggle('open', open); unfold.setAttribute('aria-expanded', String(open)); if (!open) pick(null, true) });

  // At a desk the palette sits next to the Aanvullen icon and the options line under the toolbar; on a phone both dock at the bottom.
  const phone = matchMedia(PHONE);
  function place() {
    const bar = document.getElementById('edTools'), fill = document.getElementById('edFill'), pane = document.getElementById('textPane');
    if (!bar || !pane) return;
    if (phone.matches) { pane.append(dock); dock.append(opt, pal); (fill ?? bar.lastElementChild)?.after(unfold) }
    else { (fill ?? bar.lastElementChild)?.after(pal); bar.after(opt); dock.remove(); unfold.remove() }
  }
  phone.addEventListener('change', place);
  place();

  function draw() {
    for (const b of pal.querySelectorAll<HTMLElement>('[data-tool]')) b.setAttribute('aria-pressed', String(b.dataset.tool === tool));
    opt.hidden = !tool;
    if (!tool) { opt.innerHTML = ''; return }
    const sel = host.selection();
    const extra = tool === 'erase'
      ? `<span class="seg" role="group" aria-label="Wat wissen"><button type="button" class="sm" data-erase="chords" aria-pressed="${erase === 'chords'}">Akkoorden</button><button type="button" class="sm" data-erase="bars" aria-pressed="${erase === 'bars'}">Alleen maatstrepen</button></span>`
      : tool === 'transpose'
        ? `<span class="seg tps" role="group" aria-label="Hoeveel"><button type="button" class="sm" data-semis="-1" aria-label="Halve toon lager">−½</button><b id="toolSemis" aria-live="polite">${fmtSteps(semis)}</b><button type="button" class="sm" data-semis="1" aria-label="Halve toon hoger">+½</button></span>`
        : tool === 'tab'
          ? `<span class="seg" role="group" aria-label="Waarmee beginnen">${TAB_START.map(([k, l]) => `<button type="button" class="sm" data-tab-start="${k}" aria-pressed="${tab === k}">${l}</button>`).join('')}</span>`
          : '';
    const pasteBox = tool === 'tab' && tab === 'paste'
      ? `<textarea id="toolPaste" class="topaste" rows="4" spellcheck="false" autocomplete="off" aria-label="Plak een tab (e|--3--)" placeholder="Plak een tab: e|--3--5--|, een regel per snaar">${esc(paste)}</textarea>` : '';
    opt.innerHTML = `<span class="toh">${icon(ICON[tool])}<b>${TOOL_NAME[tool]}</b></span>${extra}<span class="small tohint">${HINT[tool]}</span>` +
      (sel && tool !== 'align' ? `<button type="button" class="sm" data-on-sel>Op de selectie (regel${sel[1] - sel[0] > 1 ? `s ${sel[0] + 1}–${sel[1]}` : ` ${sel[0] + 1}`})</button>` : '') +
      `<span class="sp"></span><button type="button" class="sm" data-tool-off data-tip="Klaar met dit gereedschap (Esc)">${icon('x')}<span class="tpl"> Klaar</span></button>` +
      pasteBox + `<p class="small tomsg" role="status" id="toolMsg">${esc(msg)}</p>`;
  }

  function pick(t: ToolId | null, keepFold = false) {
    tool = t === tool ? null : t;
    if (tool && !keepFold) { dock.classList.add('open'); unfold.setAttribute('aria-expanded', 'true') }
    msg = '';
    // body.tooling: a header tap names the tool's spot, so the section panel (secbar.ts) stays shut.
    document.body.classList.toggle('tooling', !!tool);
    host.mode(!!tool);
    draw();
  }

  pal.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() });
  opt.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() });
  pal.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-tool]');
    if (b) pick(b.dataset.tool as ToolId);
  });
  opt.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const er = t.closest<HTMLElement>('[data-erase]');
    if (er) { erase = er.dataset.erase as EraseWhat; draw(); return }
    const ts = t.closest<HTMLElement>('[data-tab-start]');
    if (ts) { tab = ts.dataset.tabStart as TabStart; draw(); if (tab === 'paste') opt.querySelector<HTMLTextAreaElement>('#toolPaste')?.focus(); return }
    const se = t.closest<HTMLElement>('[data-semis]');
    if (se) { semis = Math.max(-11, Math.min(11, semis + +se.dataset.semis!)); if (!semis) semis += +se.dataset.semis!; draw(); opt.querySelector<HTMLElement>(`[data-semis="${se.dataset.semis}"]`)?.focus(); return }
    if (t.closest('[data-on-sel]') && tool) { const s = host.selection(); if (s) run(s[0], s[1] - s[0] > 1 ? s[1] : undefined); return }
    if (t.closest('[data-tool-off]')) pick(null);
  });
  opt.addEventListener('input', e => { const t = e.target as HTMLElement; if (t.id === 'toolPaste') paste = (t as HTMLTextAreaElement).value });
  // The selection button follows the editor's selection.
  document.addEventListener('selectionchange', () => { if (tool && document.activeElement?.id === 'src') { const had = !!opt.querySelector('[data-on-sel]'); if (had !== !!host.selection()) draw() } });

  function run(row: number, end?: number) {
    if (!tool) return;
    msg = '';
    const m = opt.querySelector('#toolMsg');
    if (m) m.textContent = '';
    host.apply(tool, row, end, { erase, semis, tab, paste });
  }

  // Keys: M, W, P, U, B pick a tool while the editor is open (not while typing in a field); Esc leaves.
  addEventListener('keydown', e => {
    if (!pal.isConnected || !pal.offsetParent) return;
    if (document.querySelector('dialog[open]') || document.getElementById('stage')?.hidden === false) return;
    if (e.key === 'Escape' && tool) {
      e.preventDefault(); e.stopPropagation();
      host.leave();
      pick(null);
      return;
    }
    if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
    const target = e.target;
    const typing = target instanceof Element && target.matches('input,select,textarea,[contenteditable=true]') && !(target.id === 'src' && tool);
    if (typing) return;
    const k = ORDER.find(t => KEY[t] === e.key.toUpperCase());
    if (k) { e.preventDefault(); pick(k) }
  }, true);

  return {
    active: () => tool,
    tap(row, end) { if (!tool) return false; run(row, end); return true },
    say(text) { msg = text; const m = opt.querySelector('#toolMsg'); if (m) m.textContent = text; else draw() },
    off() { if (tool) pick(null) },
  };
}
