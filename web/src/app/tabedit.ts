// The tab editor: a small grid over one staff of the song text. Rows are
// strings, each measure has fixed slots (from Maat: and the resolution picked
// here), notes are typed or tapped on a number pad. The text it writes back is
// the canonical aligned staff (song/tabgrid.ts); nothing is written when
// nothing was edited, so a hand-typed staff stays as it was.

import { namesForPart, capital } from '../song/lanes.ts';
import { familyOf } from '../music/instruments.ts';
import { esc, uid } from './core.ts';
import { icon } from './icons.ts';
import {
  addMeasure, clearCell, copyMeasure, fullness, removeMeasure, setCell, setChords, shiftCell, slotsFor, typeInto, writeGrid,
  readGrid, type Grid, type Resolution,
} from '../song/tabgrid.ts';

export interface TabEditOpen {
  /** The staff's lines (strings and palm-mute lines) and their kinds (1 string, 2 palm mute); empty for a new staff. */
  lines: string[];
  kinds: number[];
  /** The chord line directly above, if any. */
  chord: string | null;
  /** Maat: of the song. */
  time?: string;
  /** String names for a new staff. */
  names: string[];
  /** The new text (chord line, palm-mute lines and strings). Not called without an edit. */
  parts: {mine:string[];names:string[]};
  part?: string;
  done(lines: string[], part:string): void;
  /** A staff the person just asked for (Tab invoegen at a spot): Klaar writes it also without an edit. */
  fresh?: boolean;
  /** Where it goes, for the title ("Intro"). */
  where?: string;
}

const RES: [Resolution, string][] = [[8, 'Achtsten'], [16, 'Zestienden'], [3, 'Triolen']];
const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'x', 'h', 'p', 'b', 's', '~'];
const CSS = `
dialog.dlg.tg{width:min(980px,calc(var(--safe-w) - 24px))}
.tg .tgw{display:grid;gap:10px;padding:16px}
.tg .tgtop select{max-width:100%;min-height:44px}
.tg .tgtop{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tg .tgms{display:flex;flex-wrap:wrap;gap:10px}
.tg .tgm{flex:1 1 300px;min-width:0;border:1px solid var(--line);border-radius:10px;padding:6px 8px;background:var(--card)}
.tg .tgmh{display:flex;align-items:center;gap:6px;margin-bottom:4px;font-size:13px}
.tg .tgmh b{white-space:nowrap}
.tg .tgmh input{min-height:30px;width:7em;font-size:14px;padding:0 6px}
.tg .tgmh button{min-height:30px;padding:0 6px}
.tg .tgh{color:var(--mut);font-size:12px;margin-left:auto;white-space:nowrap}.tg .tgh.over{color:var(--warn-text,#a15c00)}
.tg .tgg{display:grid;gap:2px;align-items:center}
.tg .tgn{font:600 12px/1 ui-monospace,Menlo,monospace;color:var(--mut);padding-right:4px}
.tg .tgx{min-height:30px;min-width:0;padding:0;border-radius:5px;font:600 14px/1 ui-monospace,Menlo,monospace;background:transparent;border:1px solid transparent;position:relative}
.tg .tgx::before{content:"";position:absolute;left:0;right:0;top:50%;border-top:1px solid var(--line);z-index:0}
.tg .tgx span{position:relative;z-index:1;background:var(--card);padding:0 2px}.tg .tgx:hover{border-color:var(--line)}
.tg .tgx.beat{background:color-mix(in srgb,var(--line) 30%,transparent)}.tg .tgx.beat span{background:color-mix(in srgb,var(--line) 30%,var(--card))}
.tg .tgx.extra{border-style:dashed;border-color:var(--warn-text,#a15c00)}
.tg .tgx.on{border-color:var(--ink);outline:2px solid var(--acc,#e2462c);outline-offset:-1px}
.tg .tgbar,.tg .tgpad{display:flex;flex-wrap:wrap;gap:6px}
.tg .tgpad button{flex:1 0 42px;min-height:40px;font:600 16px/1 ui-monospace,Menlo,monospace}
.tg .tgbar button .ic{width:16px;height:16px}
@media(max-width:700px){.tg .tgw{padding:14px 10px calc(14px + var(--safe-b))}.tg .tgm{flex-basis:100%}.tg .tgbar button span{display:none}}
`;

let styled = false;

/** Open the editor over a staff (or a new one). */
export function openTabEditor(o: TabEditOpen) {
  if (!styled) { const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); styled = true }
  const isNew = !o.lines.length || !!o.fresh;
  let part = o.part ?? (isNew ? o.parts.mine[0] ?? '' : '');
  const options = [...new Set([part,...o.parts.mine,...o.parts.names,'Bas','5-snarige bas','Gitaar','Drums','Blazers','Toetsen'].filter(Boolean).map(capital))];
  part=capital(part);
  let res: Resolution = 8;
  const slots = () => slotsFor(o.time, res);
  const read = () => (o.lines.length ? readGrid(o.lines, o.chord, slots(), o.kinds) : null);
  let g: Grid = read() ?? { names: o.names, bare: false, slots: slots(), measures: [], tails: o.names.map(() => ''), open: '|', close: '|', above: [], below: [] };
  if (!g.measures.length) g = addMeasure(addMeasure(g));
  const freshRows = () => {
    if(!isNew || g.measures.some(m=>m.cells.some(r=>r.some(Boolean))))return;
    const names=namesForPart(part,o.names);
    g={...g,names,bare:false,tails:names.map(()=>''),measures:g.measures.map(m=>({...m,cells:names.map(()=>Array(g.slots).fill(''))}))};
  };
  freshRows();
  let dirty = isNew;
  const undo: Grid[] = [];
  let sel = { m: 0, s: 0, i: 0 }, typed = '';

  const back = document.activeElement as HTMLElement | null;
  const d = document.createElement('dialog');
  const id = 'dlg' + uid();
  d.className = 'dlg tg'; d.id = 'tabEdit'; d.setAttribute('aria-labelledby', id);
  document.body.append(d);

  const edit = (next: Grid) => { undo.push(g); if (undo.length > 100) undo.shift(); g = next; dirty = true; typed = ''; draw() };
  const cellLabel = (m: number, s: number, i: number) => `${g.names[s] || 'snaar ' + (s + 1)}, maat ${m + 1}, plek ${i + 1}`;
  const perBeat = () => (res === 16 ? 4 : res === 3 ? 3 : 2);

  const drums = () => familyOf(part)==='drums'||g.names.some(n=>n==='HH'||n==='SD'||n==='BD');
  function draw() {
    const meas = g.measures.map((me, m) => {
      const f = fullness(g, m), n = me.cells[0].length;
      const hint = f.over ? `${f.over} ${f.over === 1 ? 'plek' : 'plekken'} over` : f.full ? 'vol' : '';
      const cells = me.cells.map((row, s) => `<span class="tgn">${esc(g.names[s] || '·')}</span>` + row.map((c, i) =>
        `<button type="button" class="tgx${i % perBeat() === 0 ? ' beat' : ''}${i >= g.slots ? ' extra' : ''}${sel.m === m && sel.s === s && sel.i === i ? ' on' : ''}" data-m="${m}" data-s="${s}" data-i="${i}" aria-label="${esc(cellLabel(m, s, i))}${c ? ': ' + esc(c) : ''}" tabindex="${sel.m === m && sel.s === s && sel.i === i ? 0 : -1}">${c ? `<span>${esc(c)}</span>` : ''}</button>`).join('')).join('');
      return `<section class="tgm" data-m="${m}" aria-label="Maat ${m + 1}">
        <div class="tgmh"><b>Maat ${m + 1}</b><input data-chord="${m}" aria-label="Akkoorden boven maat ${m + 1}" placeholder="Akkoord" value="${esc(me.chords.map(c => c.name).join(' '))}" autocomplete="off" autocapitalize="off" spellcheck="false">
          <span class="tgh${f.over ? ' over' : ''}">${hint}</span>
          <button type="button" data-a="copy" data-m="${m}" aria-label="Maat ${m + 1} kopiëren" data-tip="Kopie van deze maat erachter">${icon('copy')}</button>
          <button type="button" data-a="del" data-m="${m}" aria-label="Maat ${m + 1} weghalen" data-tip="Maat weghalen">${icon('x')}</button></div>
        <div class="tgg" style="grid-template-columns:auto repeat(${n},minmax(0,1fr))">${cells}</div></section>`;
    }).join('');
    d.innerHTML = `<div class="tgw"><h2 id="${id}">${icon('hash')}<span>${isNew ? 'Tab invoegen' : 'Tab bewerken'}${o.where ? ` · ${esc(o.where)}` : ''}</span></h2>
      <div class="tgtop"><label>Voor <select id="tgPart"><option value="">Iedereen</option>${options.map(n=>`<option value="${esc(n)}"${n===part?' selected':''}>${esc(n)}${o.parts.mine.some(p=>capital(p)===n)?' (jij)':''}</option>`).join('')}</select></label>
        ${!part && !isNew && /^GDAEB?$/.test(g.names.join(''))?'<button type="button" class="sm" data-a="bass">Koppelen aan Bas</button>':''}
        <div class="seg" role="group" aria-label="Verdeling van een maat">${RES.map(([r, l]) => `<button type="button" data-res="${r}" class="${r === res ? 'on' : ''}" aria-pressed="${r === res}">${l}</button>`).join('')}</div>
        <span class="small">${esc(o.time || '4/4')} · ${g.slots} plekken per maat</span></div>
      <div class="tgms">${meas}</div>
      <div class="tgbar">
        <button type="button" data-a="add">${icon('plus')} Maat</button>
        <button type="button" data-a="left" aria-label="Noot een plek naar links" data-tip="Noot een plek naar links">${icon('left')}<span> Links</span></button>
        <button type="button" data-a="right" aria-label="Noot een plek naar rechts" data-tip="Noot een plek naar rechts">${icon('right')}<span> Rechts</span></button>
        <button type="button" data-a="clear" aria-label="Plek leegmaken" data-tip="Plek leegmaken (Delete)">${icon('eraser')}<span> Leeg</span></button>
        <button type="button" data-a="undo" aria-label="Ongedaan maken" data-tip="Ongedaan maken (Ctrl+Z)"${undo.length ? '' : ' disabled'}>${icon('undo')}<span> Terug</span></button>
      </div>
      <div class="tgpad" role="group" aria-label="Fret of teken">${(drums() ? ['x','o'] : PAD).map(k => `<button type="button" data-k="${k}">${k}</button>`).join('')}</div>
      <p class="small">${drums() ? 'Tik op een plek. Gebruik x voor de hi-hat en o voor een slag.' : 'Tik een plek en typ een fret (0 tot 24), x voor gedempt, h p b s ~ erachter voor hammer-on, pull-off, bend, slide of vibrato. Pijltjes en Tab gaan naar de volgende plek.'}</p>
      <div class="dlga"><button type="button" data-a="cancel">Annuleren</button><button type="button" class="pri" data-a="ok">Klaar</button></div></div>`;
    if (d.open) d.querySelector<HTMLElement>('.tgx.on')?.focus({ preventScroll: false });
  }

  const move = (dm: number, ds: number, di: number) => {
    let { m, s, i } = sel;
    s = Math.max(0, Math.min(g.names.length - 1, s + ds));
    i += di;
    if (dm) { m = Math.max(0, Math.min(g.measures.length - 1, m + dm)); i = Math.min(i, g.measures[m].cells[0].length - 1) }
    while (i < 0 && m > 0) { m--; i += g.measures[m].cells[0].length }
    while (i >= g.measures[m].cells[0].length && m < g.measures.length - 1) { i -= g.measures[m].cells[0].length; m++ }
    i = Math.max(0, Math.min(g.measures[m].cells[0].length - 1, i));
    sel = { m, s, i }; typed = ''; draw();
  };
  const key = (k: string) => {
    const { m, s, i } = sel, cur = g.measures[m].cells[s][i];
    const next = drums() ? (/^[xo]$/i.test(k)?k.toLowerCase():cur) : typeInto(cur, k, typed !== `${m}:${s}:${i}`);
    if (next === cur) return;
    const t = `${m}:${s}:${i}`;
    edit(setCell(g, m, s, i, next));
    typed = /^\d$/.test(k) ? t : '';
  };
  const act = (a: string, m = sel.m) => {
    if (a === 'add') { edit(addMeasure(g)); sel = { m: g.measures.length - 1, s: sel.s, i: 0 }; draw() }
    else if (a === 'copy') { edit(copyMeasure(g, m)); sel = { m: m + 1, s: sel.s, i: sel.i }; draw() }
    else if (a === 'del') { edit(removeMeasure(g, m)); sel = { m: Math.min(sel.m, g.measures.length - 1), s: sel.s, i: 0 }; draw() }
    else if (a === 'left' || a === 'right') {
      const r = shiftCell(g, sel.m, sel.s, sel.i, a === 'left' ? -1 : 1);
      if (r.grid !== g) { sel = { ...sel, i: r.slot }; edit(r.grid) }
    }
    else if (a === 'clear') { if (g.measures[sel.m].cells[sel.s][sel.i]) edit(clearCell(g, sel.m, sel.s, sel.i)) }
    else if (a === 'undo') { const u = undo.pop(); if (u) { g = u; typed = ''; dirty = true; sel.m = Math.min(sel.m, g.measures.length - 1); sel.i = Math.min(sel.i, g.measures[sel.m].cells[0].length - 1); draw() } }
    else if (a === 'bass') { part = 'Bas'; dirty=true; draw() }
    else if (a === 'cancel') end(false);
    else if (a === 'ok') end(true);
  };
  let closed = false;
  function end(ok: boolean) {
    if (closed) return; closed = true;
    if (d.open) d.close();
    d.remove();
    back?.focus?.({ preventScroll: true });
    if (ok && dirty) o.done(!isNew && !undo.length && res===8 ? [...(o.chord?[o.chord]:[]), ...o.lines] : writeGrid(g),part);
  }

  d.addEventListener('click', e => {
    const t = e.target as HTMLElement;
    const c = t.closest<HTMLElement>('.tgx');
    if (c) { sel = { m: +c.dataset.m!, s: +c.dataset.s!, i: +c.dataset.i! }; typed = ''; draw(); return }
    const r = t.closest<HTMLElement>('[data-res]');
    if (r) {
      res = +r.dataset.res! as Resolution;
      // A new resolution: a fresh staff starts over, an untouched one is read again as written,
      // an edited one is read back from its text so its notes keep their order.
      if (!o.lines.length && !undo.length) g = addMeasure(addMeasure({ ...g, slots: slots(), measures: [] }));
      else if (!dirty || (o.fresh && !undo.length)) g = read() ?? g;
      else {
        const out = writeGrid(g), chord = g.measures.some(m => m.chords.length);
        const body = chord ? out.slice(1) : out;
        const ks = body.map((_, i) => (i < g.above.length || i >= body.length - g.below.length ? 2 : 1));
        g = readGrid(body, chord ? out[0] : null, slots(), ks) ?? g;
      }
      sel = { m: 0, s: sel.s, i: 0 }; draw(); return;
    }
    const k = t.closest<HTMLElement>('[data-k]');
    if (k) { key(k.dataset.k!); return }
    const a = t.closest<HTMLElement>('[data-a]');
    if (a) act(a.dataset.a!, a.dataset.m !== undefined ? +a.dataset.m : sel.m);
  });
  d.addEventListener('change', e => {
    const inp = e.target as HTMLInputElement;
    if (inp.id==='tgPart') {part=inp.value; dirty=true; freshRows(); sel.s=0; draw(); return}
    if (inp.dataset.chord !== undefined) edit(setChords(g, +inp.dataset.chord, inp.value));
  });
  d.addEventListener('keydown', e => {
    if ((e.target as HTMLElement).closest('input,select')) return;
    if (e.key === 'Escape') { e.preventDefault(); end(false); return }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); act('undo'); return }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (!(e.target as HTMLElement).closest('.tgx')) return;
    const nav: Record<string, [number, number, number]> = { ArrowLeft: [0, 0, -1], ArrowRight: [0, 0, 1], ArrowUp: [0, -1, 0], ArrowDown: [0, 1, 0] };
    if (nav[e.key]) { e.preventDefault(); move(...nav[e.key]); return }
    if (e.key === 'Tab') { e.preventDefault(); move(0, 0, e.shiftKey ? -1 : 1); return }
    if (e.key === 'Backspace' || e.key === 'Delete') { e.preventDefault(); act('clear'); return }
    if (e.key.length === 1 && /[0-9xXoOhpbsr~\/\\]/.test(e.key)) { e.preventDefault(); key(e.key) }
  });
  d.addEventListener('cancel', e => { e.preventDefault(); end(false) });
  draw();
  d.showModal();
  d.querySelector<HTMLElement>('.tgx.on')?.focus();
}
