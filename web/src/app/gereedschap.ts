import { t as uiText, uiAttribute, uiTable } from './i18n.ts';
// The editor offers one labelled tools menu. Only the active tool
// needs space for its options, above the text or below it on a phone.
import { esc, menu, type CtxItem } from './core.ts';
import { t as tr } from './i18n.ts';
import { icon } from './icons.ts';
import { TOOL_NAME, type EraseWhat, type ToolId } from '../song/tools.ts';
import { fmtSteps } from '../song/chord.ts';

export interface ToolHost {
  align(): void;
  /** Run a tool on a row of the editor's text, or the rows [row, end). */
  apply(tool: ToolId, row: number, end: number | undefined, o: ToolOptions): void;
  /** The editor's selected rows, or null. */
  selection(): [number, number] | null;
  /** The editor switches to tool taps (no typing, no dragging) or back. */
  mode(on: boolean): void;
  /** Esc with a tool's own review open: leave it (nothing is saved). */
  leave(): void;
  /** More items under the tools (Volgen, while the editor bar has no room for it). */
  /** Items on top of the menu (Volgen while the bar has no room for it). */
  extras?(): CtxItem[];
}

/** The options line's choices: what Wissen takes, how far Transponeren goes. */
export interface ToolOptions { erase: EraseWhat; semis: number }

export interface ToolsCtl {
  active(): ToolId | null;
  /** Run the active tool on a row (a tap outside the editor's text: the sheet, the review). False when no tool is active. */
  tap(row: number, end?: number): boolean;
  /** A short line under the palette. */
  say(msg: string): void;
  off(): void;
}

const ORDER: ToolId[] = ['bars', 'erase', 'transpose', 'align', 'revoice', 'words'];
const KEY: Record<ToolId, string> = { bars: 'M', erase: 'W', transpose: 'P', align: 'U', revoice: 'A', words: 'T' };
const ICON: Record<ToolId, string> = { bars: 'bars', erase: 'eraser', transpose: 'key', align: 'align', revoice: 'chords', words: 'pencil' };
const TIP: Record<ToolId, string> = uiTable(() => ({
  revoice: uiText('uiLiedjes.kiesEenAkkoordschemaOfPlak'),
  words: uiText('uiLiedjes.haalTekstOpBijLRCLIB'),
  bars: uiText('uiLiedjes.maatstrepenHierTikEenAkkoordregel'),
  erase: uiText('uiLiedjes.wissenAkkoordenOfMaatstrepenWeghalen'),
  transpose: uiText('uiLiedjes.transponerenHierAlleenHetDeel'),
  get align() { return tr('align.question') },
}));
const HINT: Record<ToolId, string> = uiTable(() => ({
  revoice: uiText('uiLiedjes.tikEenRegelOfSectiekop'),
  words: uiText('uiLiedjes.tikEenRegelOfSectiekop2'),
  bars: uiText('uiLiedjes.tikEenAkkoordregelOfSectiekop'),
  erase: uiText('uiLiedjes.tikEenRegelOfSectiekop3'),
  transpose: uiText('uiLiedjes.tikEenRegelOfSectiekop4'),
  align: uiText('uiLiedjes.tikEenRegelMetTekst'),
}));
const PHONE = '(max-width:700px)';

export function initTools(host: ToolHost): ToolsCtl {
  let tool: ToolId | null = null, erase: EraseWhat = 'chords', semis = 1, msg = '';
  const pal = document.createElement('button');
  pal.id='toolPal'; pal.type='button';
  pal.textContent=uiText('chart.tools')+' ▾';
  pal.setAttribute('aria-haspopup','menu');
  pal.dataset.tip=uiText('uiLiedjes.gereedschapEenPlekOpHet');
  pal.onclick=()=>menu(pal,[...host.extras?.()??[],...ORDER.map((t):CtxItem=>({
    label:TOOL_NAME[t],icon:ICON[t],hint:TIP[t],kbd:KEY[t],on:t===tool,
    run:()=>{
      if (t==='align' && !document.getElementById('fillPane')) {
        if (tool) pick(null);
        host.align();
      } else pick(t);
    },
  }))],uiText('chart.tools'));
  const opt=document.createElement('div');
  opt.id='toolOpt';opt.className='toolopt';opt.hidden=true;
  const dock=document.createElement('div');
  dock.id='toolDock';dock.className='tooldock';dock.hidden=true;
  const bar=document.getElementById('edTools')!, pane=document.getElementById('textPane')!;
  document.getElementById('edFill')!.before(pal);
  const phone=matchMedia(PHONE);
  function place() {
    if (phone.matches) {pane.append(dock);dock.append(opt)}
    else {bar.after(opt);dock.remove()}
  }
  phone.addEventListener('change',place);
  place();

  function draw() {
    if (tool) pal.dataset.tool=tool; else delete pal.dataset.tool;
    dock.hidden=!tool;
    opt.hidden = !tool;
    if (!tool) { opt.innerHTML = ''; return }
    const sel = host.selection();
    const extra = tool === 'erase'
      ? `<span class="seg" role="group" aria-label="${uiAttribute('uiLiedjes.watWissen')}"><button type="button" class="sm" data-erase="chords" aria-pressed="${erase === 'chords'}">${uiText('cover.chords')}</button><button type="button" class="sm" data-erase="bars" aria-pressed="${erase === 'bars'}">${uiText('uiLiedjes.alleenMaatstrepen')}</button></span>`
      : tool === 'transpose'
        ? `<span class="seg tps" role="group" aria-label="${uiAttribute('uiLiedjes.hoeveel')}"><button type="button" class="sm" data-semis="-1" aria-label="${uiAttribute('uiLiedjes.halveToonLager')}">−½</button><b id="toolSemis" aria-live="polite">${fmtSteps(semis)}</b><button type="button" class="sm" data-semis="1" aria-label="${uiAttribute('uiLiedjes.halveToonHoger')}">+½</button></span>`
          : '';
    opt.innerHTML = `<span class="toh">${icon(ICON[tool])}<b>${TOOL_NAME[tool]}</b></span>${extra}<span class="small tohint">${HINT[tool]}</span>` +
      (sel && tool !== 'align' ? `<button type="button" class="sm" data-on-sel>Op de selectie (regel${sel[1] - sel[0] > 1 ? `s ${sel[0] + 1}–${sel[1]}` : ` ${sel[0] + 1}`})</button>` : '') +
      `<span class="sp"></span><button type="button" class="sm" data-tool-off data-tip="${tr('runband.finishTool')}">${icon('x')}<span class="tpl"> ${tr('runband.finish')}</span></button>` +
      `<p class="small tomsg" role="status" id="toolMsg">${esc(msg)}</p>`;
  }

  function pick(t: ToolId | null) {
    tool = t === tool ? null : t;
    msg = '';
    // body.tooling: a header tap names the tool's spot, so the section panel (secbar.ts) stays shut.
    document.body.classList.toggle('tooling', !!tool);
    host.mode(!!tool);
    draw();
  }

  pal.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() });
  opt.addEventListener('mousedown', e => { if ((e.target as HTMLElement).closest('button')) e.preventDefault() });
  opt.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const er = t.closest<HTMLElement>('[data-erase]');
    if (er) { erase = er.dataset.erase as EraseWhat; draw(); return }
    const se = t.closest<HTMLElement>('[data-semis]');
    if (se) { semis = Math.max(-11, Math.min(11, semis + +se.dataset.semis!)); if (!semis) semis += +se.dataset.semis!; draw(); opt.querySelector<HTMLElement>(`[data-semis="${se.dataset.semis}"]`)?.focus(); return }
    if (t.closest('[data-on-sel]') && tool) { const s = host.selection(); if (s) run(s[0], s[1] - s[0] > 1 ? s[1] : undefined); return }
    if (t.closest('[data-tool-off]')) { host.leave(); pick(null) }
  });
  // The selection button follows the editor's selection.
  document.addEventListener('selectionchange', () => { if (tool && document.activeElement?.id === 'src') { const had = !!opt.querySelector('[data-on-sel]'); if (had !== !!host.selection()) draw() } });

  function run(row: number, end?: number) {
    if (!tool) return;
    msg = '';
    const m = opt.querySelector('#toolMsg');
    if (m) m.textContent = '';
    host.apply(tool, row, end, { erase, semis });
  }

  // Keys: M, W, P, U, A, T pick a tool while the editor is open (not while typing in a field); Esc leaves.
  addEventListener('keydown', e => {
    if (!pal.isConnected || !pal.offsetParent || document.querySelector('.ctx[role=menu]')) return;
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
