import { t as uiText, uiAttribute } from './i18n.ts';
// The tab editor: a small grid over one staff of the song text. Rows are
// strings, each measure has fixed slots (from Maat: and the resolution picked
// here), notes are typed or tapped on a number pad. The text it writes back is
// the canonical aligned staff (song/tabgrid.ts); nothing is written when
// nothing was edited, so a hand-typed staff stays as it was.

import { LEGACY_SHARED_PART, capital } from '../song/lanes.ts';
import { INSTS, familyOf, partWord } from '../music/instruments.ts';
import { app, esc, overlay, toast } from './core.ts';
import { lang, t as tr } from './i18n.ts';
import { showInst } from './instpick.ts';
import { icon } from './icons.ts';
import {
  addMeasure, clearCell, copyMeasure, fullness, newGrid, removeMeasure, setCell, setChords, shiftCell, slotsFor, typeInto, writeGrid,
  readGrid, type Grid, type Resolution,
} from '../song/tabgrid.ts';
import { pasteWarnings, targetLabel } from './tabcopy.ts';
import { normalizeTab } from '../song/tabpaste.ts';
import { defaultNames, stringsFor, usesNotes, type TabTarget } from '../song/tabcard.ts';
import { rowMeasures, staffGrid } from '../song/tabinsert.ts';
import { parseStaff, staffRowHtml } from '../song/staff.ts';
import { parseChord } from '../song/chord.ts';

export interface TabEditOpen {
  lines: string[];
  kinds: number[];
  chord: string | null;
  time?: string;
  names: string[];
  parts: {mine:string[];names:string[]};
  part?: string;
  paste?: string;
  targets?: TabTarget[];
  selected?: number;
  grip?: (chord: string, section: string) => (number | null)[] | null;
  fret?: { value: string; name: string; measure: number };
  /** Invoeren zoals je leest (S92): the editor shows the sheet's pitch, not the band's (a written key). */
  note?: string;
  done(lines: string[], part: string, target?: TabTarget): void;
}

const RES: [Resolution, string][] = [[8, 'tabsheet.eighths'], [16, 'tabsheet.sixteenths'], [3, 'tabsheet.triplets']];
const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'x', 'h', 'p', 'b', 's', '~'];
const CSS = `
dialog.dlg.tg{width:min(980px,calc(var(--safe-w) - 24px))}
.tg .tgw{display:grid;gap:10px;padding:16px}
.tg .tgtop select{max-width:100%;min-height:44px}
.tg .tgtop{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.tg .tgpitch{margin:0;font-size:13px;color:var(--mut)}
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

#tabEdit .ovHead h2{flex:1;margin:0;font-size:17px}
#tabEdit .ovHead [data-a=ok]{min-height:44px}
#tabEdit .ovBack{display:none}
#tabEdit .tgw{display:grid;grid-template-columns:minmax(0,1fr);grid-auto-rows:max-content;align-content:start;gap:12px}
.tgtop label{display:grid;gap:4px;min-width:0;flex:1 1 155px;font-size:13px;font-weight:600}
.tgtop select{width:100%;text-overflow:ellipsis}
.tgmode,.tgline{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.tgmode button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
.tg .tgpad{flex:none;padding:10px 14px calc(10px + var(--safe-b));background:var(--bg);border-top:1px solid var(--line);display:grid;grid-template-columns:repeat(auto-fit,minmax(45px,1fr));gap:4px}
#tabEdit .tgpad[hidden]{display:none}
.tg .tgpad button{padding:0;min-width:0;min-height:44px}
.tg .tgx{touch-action:pan-y}.tg .tgx.drag{background:var(--acc)}
.tg .tgscore{--ak-px:1px;background:white;color:#141210;padding:8px;margin-top:8px;width:max-content;min-width:100%;font:14px/1.2 ui-monospace,Menlo,monospace;white-space:pre}
.tg .tgpreview{padding:10px;border:1px solid var(--line);border-radius:10px;overflow:auto;min-width:0}
.tg pre,.tg textarea{font:14px/1.35 ui-monospace,Menlo,monospace;white-space:pre;margin:4px 0}
.tg textarea{width:100%;max-width:100%;overflow:auto}
.tg .tgwarn{color:var(--warn-text,#a15c00);border-inline-start:3px solid currentColor;padding-inline-start:8px;overflow-wrap:anywhere}
.tg .tgwarn:empty{display:none}
.tg .tgmh input{min-width:0;flex:1}
.tg .tgops{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}
.tg .tgops button{flex:1 1 100px;min-height:42px}
.tg .tgmh button{min-width:40px;min-height:40px}
.tg .tgsel{font-size:32px;text-align:center;padding:12px}
.tg .tgm{max-width:100%}
.tg .tgg{overflow:auto;scrollbar-width:thin}
@media(max-width:700px){
 #tabEdit.dlg[open]{margin:0;inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);width:var(--safe-w);height:var(--safe-h);max-height:var(--safe-h);max-width:var(--safe-w);border:0;border-radius:0}
 #tabEdit.dlg.tgfix[open]{height:auto;max-height:var(--safe-h);margin:auto 0 0;border-radius:16px 16px 0 0}
 #tabEdit .ovHead{padding:6px 10px;gap:6px}
 #tabEdit .tgw{padding:10px;gap:8px}
 .tg .tgtop{display:grid;grid-template-columns:1fr 1fr}
 .tg .tgtop label:nth-child(2){grid-column:1/-1;grid-row:2}
 .tg .tgms{display:flex;flex-wrap:nowrap;overflow-x:auto;scroll-snap-type:x mandatory;overscroll-behavior-x:contain;scrollbar-width:thin}
 .tg .tgm{flex:0 0 100%;box-sizing:border-box;scroll-snap-align:start}
 .tg .tgbar button span{display:none}
 .tg .tgpad{grid-template-columns:repeat(8,minmax(0,1fr));padding-inline:8px}
 .tg .tgx{min-height:36px}
 .tg .tgpad[data-small]{grid-template-columns:repeat(4,minmax(0,1fr))}
}
`;

const tuningOptions = () => [
  ['4 · E A D G','G D A E'], ['5 · B E A D G','G D A E B'], ['6 · '+tr('tabsheet.standard'),'e B G D A E'],
  ['6 · drop D','e B G D A D'], ['7 · B E A D G B E','e B G D A E B'], ['8 · F♯ B E A D G B E','e B G D A E B F#'],
];
const NOTES = ['C','C#','D','Eb','E','F','F#','G','Ab','A','Bb','B','.'];
let styled = false;

export function openTabEditor(o: TabEditOpen) {
  if (!styled) { const s = document.createElement('style'); s.textContent = CSS; document.head.append(s); styled = true }
  const fresh = !o.lines.length, fix = o.fret;
  const d = document.createElement('dialog');
  d.className = 'dlg tg' + (fix ? ' tgfix' : ''); d.id = 'tabEdit';
  d.innerHTML = `<header><h2>${fix ? uiText('uiLiedjes.nootAanpassen') : fresh ? uiText('uiLiedjes.tabInvoegen') : uiText('uiLiedjes.tabBewerken')}</h2><button class="pri" data-a="ok">${fix ? tr('tabsheet.save') : tr('runband.finish')}</button><button class="ovClose" data-a="cancel" aria-label="${uiAttribute('common.close')}">${icon('x')}</button></header>
    <div class="ovBody tgw"></div><div class="tgpad" role="group" aria-label="${uiAttribute('uiLiedjes.notenInvoeren')}"></div>`;
  const body = d.querySelector<HTMLElement>('.tgw')!, pad = d.querySelector<HTMLElement>('.tgpad')!;
  const ok = d.querySelector<HTMLButtonElement>('[data-a=ok]')!;
  let chosen = o.selected ?? 0;
  const target = () => o.targets?.[chosen];
  const options = [...new Set([...(o.part ? [o.part] : []), ...o.parts.mine, ...o.parts.names, 'Bas', 'Gitaar', 'Drums', 'Blazers',
    ...INSTS.map(i => partWord(i.word))].filter(n => n && n !== LEGACY_SHARED_PART).map(capital))];
  let part = o.part === LEGACY_SHARED_PART ? '' : capital(o.part ?? o.parts.mine[0] ?? ''), chosenPart = !fresh;
  let res: Resolution = 8, dirty = false, textMode = false, raw = '', kept = false;
  const slots = () => slotsFor(o.time, res);
  const notes = () => usesNotes(part);
  const drums = () => familyOf(part) === 'drums';
  const fallback = () => fresh && o.names.length && !drums() && part === capital(o.parts.mine[0] ?? '')
    ? o.names : stringsFor(part, defaultNames);
  const blank = (names = fallback(), grips = false) => {
    const where = target();
    const measures = rowMeasures(where?.chord ?? '');
    if (notes()) return newGrid(['Noot'], 4, measures.length || 1);
    const g = staffGrid({ names, measures, time:o.time, grip:grips ? sym => o.grip?.(sym, where?.section || '') ?? null : undefined }, res);
    // The existing chord line stays above the lyric. Never duplicate it inside the part.
    for (const m of g.measures) m.chords = [];
    return g;
  };
  const readNotes = (text: string) => {
    const bars = text.trim().split('|').map(x => x.trim()).filter(Boolean).map(x => x.split(/\s+/));
    if (!bars.length || bars.some(b => b.some(n => n !== '.' && n !== '%' && !parseChord(n)))) return null;
    const g = newGrid(['Noot'], 4, bars.length);
    bars.forEach((b, m) => { g.measures[m].cells[0] = b.map(x => x === '.' ? '' : x) });
    return g;
  };
  const initial = [...(o.chord ? [o.chord] : []), ...o.lines];
  const read = () => notes() ? readNotes(o.lines.join('\n')) : readGrid(o.lines, o.chord, slots(), o.kinds);
  const original = fresh ? null : read();
  let g = original ?? blank();
  if (g.bare) { g.names = o.names.length === g.names.length ? o.names : fallback(); g.bare = false }
  if (!fresh && !original) { raw = initial.join('\n'); textMode = true }
  let typed = '', sel = {m:0, s:0, i:0}, fret = fix?.value ?? '', menu = -1;
  let changedGrid = false;
  const undo: Grid[] = [];
  const output = () => !changedGrid && !fresh ? initial : notes()
    ? ['| ' + g.measures.map(m => m.cells[0].map(n => n || '.').join(' ')).join(' | ') + ' |']
    : writeGrid(g);
  const textResult = () => {
    const result = normalizeTab(raw,{part,warnings:pasteWarnings});
    if (result.parts.length === 1 && result.parts[0].strings.length === g.names.length) {
      return normalizeTab(raw,{part,strings:g.names,warnings:pasteWarnings});
    }
    return result;
  };
  function pasteText(text:string) {
    const result = normalizeTab(text);
    if (result.parts.length === 1) {
      const first = result.parts[0];
      if (!chosenPart && options.includes(first.part)) part=first.part;
      if (first.strings.length && !notes()) g=blank(first.strings);
    }
    raw=text; textMode=true; dirty=true; kept=false; draw();
  }
  const oneSystem = () => {
    if (notes()) return readNotes(raw);
    const result = textResult(), systems = result.parts.flatMap(p => p.systems);
    if (systems.length !== 1 || result.shared.length || result.warnings.length) return null;
    const system = systems[0];
    return readGrid(system.lines, system.chord, slots(), system.kinds);
  };
  function preview() {
    const t = target();
    const p = body.querySelector<HTMLElement>('.tgpreview')!;
    const grid = textMode ? oneSystem() : g;
    const offer = textMode && !notes() ? textResult() : undefined;
    const error = body.querySelector<HTMLElement>('.tgwarn')!;
    const mixed = !!offer?.shared.length && offer.parts.reduce((n,p)=>n+p.systems.length,0)<2;
    const invalid = textMode && !grid && (!offer?.parts.length || offer.warnings.length > 0 || mixed);
    const keep = uiText('uiLiedjes.alsTekstHouden');
    error.innerHTML = invalid ? `<b>${uiText('uiLiedjes.dezeRegelsLezenNietAls2')}</b>
      ${(offer?.shared ?? []).map(l => `<div>${esc(l)}</div>`).join('')}
      ${(offer?.warnings ?? []).map(w => `<div>${esc(w)}</div>`).join('')}
      <div class="tgline"><button data-a="keep" aria-pressed="${kept}">${kept ? tr('tabsheet.kept') : keep}</button>
      <button data-a="remove">${uiText('firstbook.remove')}</button></div>` : '';
    ok.disabled = !!(textMode && dirty && (!raw.trim() || invalid && !kept));
    const show = textMode ? offer?.text ?? raw : output().join('\n');
    let picture = `<pre>${esc((t?.chord ? t.chord + '\n' : '') + show)}</pre>`;
    if (grid && !notes()) {
      // Render with the same drawing primitives as the song sheet.
      const out = writeGrid(grid), hasChord = grid.measures.some(m=>m.chords.length);
      const above = hasChord ? out.shift() : t?.chord;
      const kinds = out.map((_,i)=>i<grid.above.length || i>=out.length-grid.below.length ? 2 : 1);
      const staff = parseStaff(out,kinds);
      if (staff) picture = `<div class="tgscore">${above ? esc(above) : ''}${staff.rows.map((_,i)=>
        `<div class="ak-st" style="width:${staff.width}ch;height:1.2em">${staffRowHtml(staff,i)}</div>`).join('')}</div>`;
    }
    p.innerHTML = `<b>${esc(tr('tabsheet.preview',{name:app.me?.name || uiText('firstday.theBand')}))}</b>${picture}`;
    const raster = body.querySelector<HTMLButtonElement>('[data-a=raster]')!;
    raster.disabled = textMode && !grid;
    if (textMode && !grid && !invalid) error.textContent = tr('runband.finishTab');
  }
  function draw(focus = true) {
    if (fix) {
      body.innerHTML = `<div class="tgsel">${esc(fix.name)} · ${esc(tr('tabsheet.bar',{n:fix.measure}))} · <b>${esc(fret || '–')}</b></div><div class="tgline"><button data-a="clear">${uiText('uiLiedjes.nootWeghalen')}</button><button data-a="undo">${uiText('uiLiedjes.herstellen')}</button></div>`;
      pad.innerHTML = PAD.slice(0,10).map(k => `<button data-k="${k}">${k}</button>`).join('');
      return;
    }
    const grid = g.measures.map((me,m) => {
      const n = me.cells[0].length, f = fullness(g,m);
      const cells = me.cells.map((row,s) => `<span class="tgn">${esc(notes() ? tr('tabsheet.note') : g.names[s])}</span>` + row.map((c,i) =>
        `<button type="button" class="tgx${i % 2 === 0 ? ' beat' : ''}${sel.m === m && sel.s === s && sel.i === i ? ' on' : ''}" data-m="${m}" data-s="${s}" data-i="${i}" aria-label="${esc(notes() ? tr('tabsheet.note') : g.names[s])}, ${esc(tr('tabsheet.bar',{n:m+1}))}, ${esc(tr('tabsheet.slot',{n:i+1}))}${c ? ': ' + esc(c) : ''}" tabindex="${sel.m === m && sel.s === s && sel.i === i ? 0 : -1}">${c ? `<span>${esc(c)}</span>` : ''}</button>`).join('')).join('');
      return `<section class="tgm" data-m="${m}" aria-label="${uiAttribute('uiLiedjes.maat')} ${m+1}">
        <div class="tgmh"><b>${uiText('uiLiedjes.maat')} ${m+1}</b>${notes() ? '' : `<input data-chord="${m}" aria-label="${uiAttribute('uiLiedjes.akkoordenBovenMaat')} ${m+1}" placeholder="${uiAttribute('uiLiedjes.akkoord')}" value="${esc(me.chords.map(c=>c.name).join(' '))}">`}
          <span class="tgh">${f.over ? tr('tabsheet.over',{n:f.over}) : f.full ? tr('tabsheet.full') : ''}</span>
          <button data-a="menu" data-m="${m}" aria-expanded="${menu===m}" aria-label="${esc(tr('tabsheet.editBar',{n:m+1}))}">${icon('dots')}</button></div>
        ${menu===m ? `<div class="tgops">${[['before',tr('tabsheet.before')],['after',tr('tabsheet.after')],['copy',tr('tabsheet.copy')],['del',tr('tabsheet.remove')]].map(([a,l]) => `<button data-a="${a}" data-m="${m}">${l}</button>`).join('')}</div>` : ''}
        <div class="tgg" style="grid-template-columns:auto repeat(${n},minmax(${n>8?'32px':'0'},1fr))">${cells}</div></section>`;
    }).join('');
    const current = g.names.join(' '), tunings = tuningOptions();
    const partLabel = (n:string) => lang()==='nl' || o.parts.names.includes(n) ? n : n==='Blazers' ? uiText('family.wind') : showInst(n);
    const presets = tunings.some(([,v])=>v===current) ? tunings : [[g.names.slice().reverse().join(' '), current], ...tunings];
    body.innerHTML = `<div class="tgtop"><label>${esc(tr('tabsheet.for'))}<select id="tgPart"><option value="">${esc(tr('tabsheet.everyone'))}</option>${options.map(n=>`<option value="${esc(n)}"${n===part?' selected':''}>${esc(partLabel(n))}${o.parts.mine.some(p=>capital(p)===n)?' '+esc(tr('tabsheet.you')):''}</option>`).join('')}</select></label>
      ${o.targets ? `<label>${esc(tr('tabsheet.where'))}<select id="tgWhere">${o.targets.map((t,i)=>`<option value="${i}"${i===chosen?' selected':''}>${esc(targetLabel(t))}</option>`).join('')}</select></label>` : ''}
      ${notes() || drums() ? '' : `<label>${esc(tr('tabsheet.strings'))}<select id="tgStrings">${presets.map(([l,v])=>`<option value="${esc(v)}"${v===current?' selected':''}>${esc(l)}</option>`).join('')}<option value="custom">${esc(tr('tabsheet.custom'))}</option></select></label>`}</div>
      ${o.note ? `<p class="tgpitch">${esc(o.note)}</p>` : ''}
      <div class="tgmode"><button data-a="raster" aria-pressed="${!textMode}">${uiText('uiLiedjes.raster')}</button><button data-a="text" aria-pressed="${textMode}">${uiText('songs.textTab')}</button>
      ${!textMode && !notes() ? `<select id="tgRes" aria-label="${esc(tr('tabsheet.resolution'))}">${RES.map(([r,l])=>`<option value="${r}"${res===r?' selected':''}>${esc(tr(l))}</option>`).join('')}</select>` : ''}
      ${fresh && !textMode && !notes() && !drums() && target()?.chord && !changedGrid ? `<button data-a="grips">${uiText('uiLiedjes.uitDeGrepen')}</button>` : ''}</div>
      ${textMode ? `<textarea id="tgText" rows="9" spellcheck="false" aria-label="${uiAttribute('uiLiedjes.tabAlsTekst')}">${esc(raw)}</textarea>` :
      `<div class="tgms">${grid}</div><div class="tgbar">
        <button data-a="add">${icon('plus')} ${uiText('uiLiedjes.maat')}</button>
        <button data-a="left" aria-label="${uiAttribute('uiLiedjes.nootNaarLinks')}">${icon('left')}</button>
        <button data-a="right" aria-label="${uiAttribute('uiLiedjes.nootNaarRechts')}">${icon('right')}</button>
        <button data-a="clear" aria-label="${uiAttribute('uiLiedjes.plekLeegmaken')}">${icon('eraser')}</button>
        <button data-a="undo" aria-label="${uiAttribute('uiAgenda.ongedaanMaken')}"${undo.length?'':' disabled'}>${icon('undo')}</button></div>`}
      <div class="tgwarn" role="status"></div><div class="tgpreview"></div>`;
    const keys = notes() ? NOTES : drums() ? ['x','o'] : PAD;
    pad.hidden = textMode; pad.toggleAttribute('data-small', drums());
    pad.innerHTML = keys.map(k=>`<button data-k="${k}">${k}</button>`).join('');
    preview();
    if (d.open && focus) {
      const on = body.querySelector<HTMLElement>('.tgx.on');
      on?.focus({preventScroll:true});
      if (on) on.scrollIntoView({block:'nearest',inline:'nearest'});
      else body.querySelector('textarea')?.focus({preventScroll:true});
    }
  }

  const edit = (next: Grid, m = sel.m) => {
    undo.push(g); if (undo.length > 100) undo.shift();
    g = next; dirty = changedGrid = true; typed = ''; menu = -1;
    sel.m = Math.min(m, g.measures.length-1);
    sel.s = Math.min(sel.s, g.names.length-1);
    sel.i = Math.min(sel.i, g.measures[sel.m].cells[0].length-1);
    draw();
  };
  const key = (k: string) => {
    if (fix) {
      if (/^\d$/.test(k)) {
        fret = typeInto(fret, k, !typed); typed = 'fret'; dirty = fret !== fix.value; draw();
      }
      return;
    }
    const {m,s,i} = sel, cur = g.measures[m].cells[s][i];
    const next = notes() ? (k === '.' ? '' : NOTES.includes(k.toUpperCase()) ? k.toUpperCase() : NOTES.includes(k) ? k : cur)
      : drums() ? (/^[xo]$/i.test(k) ? k.toLowerCase() : cur) : typeInto(cur,k,!typed);
    if (next !== cur) edit(setCell(g,m,s,i,next));
    typed = /^\d$/.test(k) ? 'digit' : '';
  };
  const retune = (names:string[]) => {
    if (textMode) {
      const current = oneSystem();
      if (!current) { toast(uiText('uiLiedjes.pasDeSnarenVanDeze')); draw(); return }
      g=current;
    }
    const shorter = g.names.length > names.length;
    const lost = shorter && g.measures.some(m=>m.cells.slice(names.length).some(r=>r.some(Boolean)));
    if (lost) { toast(uiText('uiLiedjes.opDeSnarenDieWegvallen')); draw(); return }
    const next = {...g,names,bare:false,tails:names.map((_,i)=>g.tails[i] ?? ''),
      measures:g.measures.map(m=>({...m,cells:names.map((_,i)=>m.cells[i] ?? Array(m.cells[0].length).fill(''))}))};
    textMode=false;
    edit(next);
  };
  function save() {
    if (ok.disabled) return;
    let result = output(), label = part;
    if (fix) result = [fret];
    else if (textMode && dirty) {
      if (kept) { result = raw.split('\n'); label = '' }
      else if (notes()) { g = oneSystem()!; changedGrid = true; result = output() }
      else {
        const parsed = textResult();
        const all = parsed.parts.flatMap(p=>p.systems);
        if (all.length === 1 && !parsed.shared.length) {
          const s = all[0];
          result = [...(s.chord ? [s.chord] : []), ...s.lines];
        } else {
          result = parsed.text.replace(/\n$/, '').split('\n'); label = '';
        }
      }
    }
    d.close(); d.remove();
    if (dirty) o.done(result,label,target());
  }
  function act(a:string,m = sel.m) {
    if (a === 'ok') { save(); return }
    if (fix) {
      if (a==='clear' || a==='undo') {
        fret = a === 'clear' ? '' : fix.value; typed=''; dirty = fret !== fix.value; draw();
      }
      return;
    }
    if (a === 'menu') {
      menu = menu === m ? -1 : m; sel.m=m; sel.i=0; draw(false);
      body.querySelector(`[data-m="${m}"].tgm`)?.scrollIntoView({block:'nearest',inline:'nearest'});
      return;
    }
    menu = -1;
    if (a === 'text' && !textMode) {
      raw = output().join('\n'); textMode = true; kept = false; draw(); body.querySelector('textarea')?.select();
    } else if (a === 'raster' && textMode) {
      const next = oneSystem();
      if (next) { g = next; textMode=false; kept=false; changedGrid ||= dirty; sel={m:0,s:0,i:0}; draw() }
    } else if (a === 'keep') { kept = true; preview() }
    else if (a === 'remove') {
      const remove = new Set(textResult().shared);
      raw = raw.split('\n').filter(l=>!remove.has(l)).join('\n');
      dirty = true; kept=false; draw();
    } else if (a === 'grips') edit(blank(g.names, true));
    else if (a === 'before') edit(addMeasure(g,m-1),m);
    else if (a === 'after') edit(addMeasure(g,m),m+1);
    else if (a === 'add') edit(addMeasure(g),g.measures.length);
    else if (a === 'copy') edit(copyMeasure(g,m),m+1);
    else if (a === 'del') edit(removeMeasure(g,m),m);
    else if (a === 'left' || a === 'right') {
      const r=shiftCell(g,sel.m,sel.s,sel.i,a==='left'?-1:1);
      if (r.grid!==g) { sel.i=r.slot; edit(r.grid) }
    } else if (a === 'clear' && g.measures[sel.m].cells[sel.s][sel.i]) edit(clearCell(g,sel.m,sel.s,sel.i));
    else if (a === 'undo' && undo.length) {
      g=undo.pop()!; typed=''; sel.m=Math.min(sel.m,g.measures.length-1);
      sel.s=Math.min(sel.s,g.names.length-1);
      sel.i=Math.min(sel.i,g.measures[sel.m].cells[0].length-1); draw();
    }
  }

  type Cell = {m:number;s:number;i:number};
  const cellOf = (c: HTMLElement):Cell => ({m:+c.dataset.m!,s:+c.dataset.s!,i:+c.dataset.i!});
  let held: HTMLElement | null = null, hold = 0, swiped = 0;
  let start: { x:number; y:number } | undefined;
  body.addEventListener('pointerdown', e => {
    const c=(e.target as HTMLElement).closest<HTMLElement>('.tgx');
    if (!c || !e.isPrimary) return;
    start={x:e.clientX,y:e.clientY};
    if (!c.textContent) return;
    hold=window.setTimeout(()=>{ held=c; c.classList.add('drag'); c.setPointerCapture(e.pointerId) },380);
  });
  const unhold = () => { clearTimeout(hold); held?.classList.remove('drag'); held=null };
  body.addEventListener('pointermove',e=>{
    if (start && !held && Math.hypot(start.x-e.clientX,start.y-e.clientY)>8) clearTimeout(hold);
  });
  body.addEventListener('pointercancel',()=>{ start=undefined; unhold() });
  body.addEventListener('pointerup', e => {
    const from = held && cellOf(held), dx = start ? start.x-e.clientX : 0;
    start=undefined;
    unhold();
    const strip=body.querySelector<HTMLElement>('.tgms');
    if (!from && strip && strip.scrollWidth>strip.clientWidth && Math.abs(dx)>32) {
      swiped=Date.now();
      strip.scrollBy({left:Math.sign(dx)*strip.clientWidth,behavior:'smooth'});
      return;
    }
    const c = document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('.tgx');
    if (!from || !c) return;
    const to = cellOf(c);
    if (g.measures[to.m].cells[to.s][to.i]) return;
    const value = g.measures[from.m].cells[from.s][from.i];
    sel=to;
    edit(setCell(clearCell(g,from.m,from.s,from.i),to.m,to.s,to.i,value));
  });
  d.addEventListener('click', e=>{
    const t=e.target as HTMLElement, c=t.closest<HTMLElement>('.tgx');
    if (c) { if (Date.now()-swiped>250) { sel=cellOf(c); typed=''; draw() } return }
    const b=t.closest<HTMLElement>('button');
    if (b?.dataset.k) key(b.dataset.k);
    else if (b?.dataset.a) act(b.dataset.a, b.dataset.m===undefined ? sel.m : +b.dataset.m);
  });
  d.addEventListener('paste', e=>{
    if (fix || (e.target as Element).matches('input,select')) return;
    if (textMode) {
      const box = body.querySelector('textarea')!;
      if (box.selectionStart!==0 || box.selectionEnd!==box.value.length) return;
    }
    const text=e.clipboardData?.getData('text/plain');
    if (!text) return;
    e.preventDefault(); pasteText(text);
  });
  body.addEventListener('input',e=>{
    const t=e.target as HTMLInputElement;
    if (t.id==='tgText') { raw=t.value; dirty=true; kept=false; preview() }
    if (t.dataset.chord !== undefined) {
      const m = +t.dataset.chord;
      const next=setChords(g,m,t.value);
      undo.push(g); if (undo.length > 100) undo.shift();
      dirty=changedGrid=true; g=next; preview();
    }
  });
  body.addEventListener('change',e=>{
    const t=e.target as HTMLInputElement;
    if (t.id==='tgWhere') {
      chosen=+t.value;
      if (!changedGrid) { g=blank(g.names); sel={m:0,s:0,i:0} }
      draw(false); return;
    }
    if (t.id==='tgPart') {
      if (g.measures.some(m=>m.cells.some(r=>r.some(Boolean))) && (usesNotes(t.value)!==notes() || (familyOf(t.value)==='drums')!==drums())) {
        toast(uiText('uiLiedjes.maakDeNotenEerstLeeg')); t.value=part; return;
      }
      chosenPart=true; part=t.value; sel={m:0,s:0,i:0}; typed='';
      if (!fresh) dirty=true;
      if (!g.measures.some(m=>m.cells.some(r=>r.some(Boolean)))) { g=blank(); undo.length=0 }
      draw(false); return;
    }
    if (t.id==='tgStrings') {
      if (t.value==='custom') {
        const f=document.createElement('form'); f.className='tgline';
        f.innerHTML=`<label>${uiText('uiLiedjes.laagNaarHoog')} <input value="${esc(g.names.slice().reverse().join(' '))}" required></label><button>${uiText('uiLiedjes.gebruiken')}</button>`;
        body.querySelector('.tgtop')!.after(f);
        const field=f.querySelector('input')!;
        field.focus();field.select();
        f.onsubmit=event=>{
          event.preventDefault();
          const names=field.value.trim().split(/\s+/).reverse();
          if (names.length<2 || names.length>8 || names.some(n=>!/^[A-Ga-g][#b]?$/.test(n))) {
            field.setCustomValidity(uiText('uiLiedjes.geef2Tot8Noten')); field.reportValidity(); return;
          }
          retune(names);
        };
        field.oninput=()=>field.setCustomValidity('');
      } else retune(t.value.split(' '));
      return;
    }
    if (t.id==='tgRes') {
      res=+t.value as Resolution;
      const out=output(), chord=g.measures.some(m=>m.chords.length);
      const lines=chord ? out.slice(1) : out;
      const kinds=lines.map((_,i)=>i<g.above.length || i>=lines.length-g.below.length ? 2 : 1);
      const next=readGrid(lines,chord ? out[0] : null,slots(),kinds);
      if (next) edit(next);
    }
    if (t.dataset.chord!==undefined && g.measures[+t.dataset.chord].chords.map(c=>c.name).join(' ')!==t.value.trim()) edit(setChords(g,+t.dataset.chord,t.value));
  });
  d.addEventListener('keydown',e=>{
    if (e.key==='Escape') return;
    if ((e.target as HTMLElement).closest('input,select,textarea')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase()==='z') { e.preventDefault();act('undo');return }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (fix && /^\d$/.test(e.key)) { e.preventDefault(); key(e.key); return }
    if (!(e.target as HTMLElement).closest('.tgx')) return;
    if (e.key==='Backspace' || e.key==='Delete') { e.preventDefault(); act('clear'); return }
    if (['Tab','ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(e.key)) {
      e.preventDefault(); typed='';
      if (e.key==='ArrowUp' || e.key==='ArrowDown') sel.s=Math.max(0,Math.min(g.names.length-1,sel.s+(e.key==='ArrowUp'?-1:1)));
      else {
        sel.i+=e.key==='ArrowLeft'||e.key==='Tab'&&e.shiftKey?-1:1;
        if (sel.i<0 && sel.m>0) sel.i=g.measures[--sel.m].cells[0].length-1;
        else if (sel.i>=g.measures[sel.m].cells[0].length && sel.m<g.measures.length-1) {sel.m++;sel.i=0}
        sel.i=Math.max(0,Math.min(sel.i,g.measures[sel.m].cells[0].length-1));
      }
      draw();
    } else if (e.key.length===1) { e.preventDefault(); key(e.key) }
  });
  if (o.paste) pasteText(o.paste); else draw();
  d.addEventListener('close',()=>{unhold();d.remove()},{once:true});
  overlay({kind: fix ? 'ask' : 'page',root:d,head:d.querySelector('header')!,dirty:()=>dirty,focusHeading:true});
  if (!fix) body.querySelector<HTMLElement>('.tgx.on')?.focus({preventScroll:true});
}
