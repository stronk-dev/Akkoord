// ChordPro in the songs screen: offer to convert a ChordPro paste, download a
// song as .cho, open a ChordPro (or plain text) file as a new song.
import { fromChordPro, toChordPro, looksLikeChordPro } from '../song/chordpro.ts';
import { parseSong } from '../song/parse.ts';
import { NEW_SONG } from '../song/edit.ts';
import { $, toast, laneChoices, esc, on } from './core.ts';
import { classifyPaste, normalizeTab } from '../song/tabpaste.ts';
import { placeTab, tabTargets } from '../song/tabcard.ts';
import { applySource, insertTab, refreshFolds } from './editor.ts';
import { icon } from './icons.ts';

const EXT = /\.(?:cho|chopro|chordpro|crd|pro)$/i;

/** Hold the clipboard text outside the editor (and its autosave) until
 * the author chooses. Ordinary lyrics and chords still paste natively. */
export function bindChordProPaste(ta: HTMLTextAreaElement) {
  const bar = document.createElement('div');
  bar.className = 'banner'; bar.id = 'cpOffer'; bar.hidden = true;
  $('conflict').after(bar);
  const hide = () => { bar.hidden = true; bar.replaceChildren(); bar.onclick = null };
  on('route',hide);
  ta.addEventListener('input',hide);
  ta.addEventListener('paste', e => {
    hide();
    if (ta.readOnly) return;
    const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
    const kind = classifyPaste(text);
    if (kind === 'plain' || kind === 'chords-lyrics') return;
    e.preventDefault();
    const base = ta.value, start = ta.selectionStart, end = ta.selectionEnd;
    const fresh = !base.trim() || base.trim() === NEW_SONG.trim() || start === 0 && end === base.length;
    const offer = normalizeTab(text);
    const row = base.slice(0,start).split('\n').length-1;
    const {targets,selected} = tabTargets(base,row,laneChoices().names);
    const at = targets[selected], part = offer.parts[0];
    const tab = kind === 'tab' && part;
    const measures = offer.parts.flatMap(p=>p.systems).reduce((n,s) => {
      const row = s.lines[s.kinds.indexOf(1)];
      return n + Math.max(1,(row.match(/\|+/g)?.length ?? 0)-1);
    },0);
    const title = kind === 'chordpro' ? 'Dit is ChordPro.' : kind === 'ug' ? 'Tabsite herkend.' : tab ?
      `${part.part === 'Bas' ? 'Bastab' : 'Tab'} herkend · ${part.strings.length} snaren · ${measures} ${measures===1?'maat':'maten'}` +
      (offer.shared.length ? ` · ${offer.shared.length} ${offer.shared.length===1?'regel':'regels'} tekst ertussen` : '') +
      (fresh ? '' : ' · '+at.label) : 'Deze regels lezen niet als tab.';
    const add = kind === 'chordpro' ? 'Omzetten' : kind === 'ug' ? 'Opschonen' :
      offer.parts.length===1 ? 'Toevoegen voor '+part.part : 'Partijen toevoegen';
    bar.innerHTML = `<div style="min-width:0;max-width:100%"><strong>${esc(title)}</strong>
      ${offer.warnings.map(w=>`<div>${esc(w)}</div>`).join('')}
      <pre style="overflow:auto;max-height:7em;white-space:pre;margin:.4em 0">${esc(offer.text)}</pre>
      <span class="row">${kind==='tab'&&!tab?'':`<button class="pri" data-cp="yes">${icon('plus')} ${esc(add)}</button>`}
      ${tab ? '<button data-cp="all">Voor iedereen</button>' : ''}
      ${tab && !fresh && start===end ? '<button data-cp="edit">Tab bewerken</button>' : ''}
      <button data-cp="no">Als tekst laten</button><button data-cp="cancel">Annuleren</button></span></div>`;
    bar.hidden = false;
    bar.onclick = ev => {
      const choice = (ev.target as HTMLElement).closest<HTMLElement>('[data-cp]')?.dataset.cp;
      if (!choice) return;
      hide();
      if (choice==='cancel' || ta.value !== base || ta.readOnly) return;
      if (choice==='edit') { insertTab(row,text); return }
      const next = choice==='no' ? text : choice==='all' ? normalizeTab(text,{part:'Iedereen'}).text : offer.text;
      applySource(fresh ? next : tab && choice!=='no' && start===end
        ? placeTab(base,at,next.replace(/\n$/,'').split('\n'))
        : base.slice(0,start)+next+base.slice(end));
      refreshFolds();
    };
  });
}

/** Inspector buttons ("Meer" panel); clicks go to chordProAction. */
export function chordProButtons(): string {
  return `<h3>ChordPro</h3><div class="row"><button data-a="cpOut">${icon('download')} ChordPro downloaden</button>
    <button data-a="cpIn">${icon('upload')} Bestand openen</button></div>
    <p class="small">Voor andere apps (.cho). Openen maakt een nieuw liedje van een .cho/.chopro/.crd/.pro of tekstbestand.</p>`;
}

/** Handle a chordPro button; returns false when `a` is not one of ours. */
export function chordProAction(a: string | undefined, text: string, create: (body: string) => unknown): boolean {
  if (a === 'cpOut') {
    const name = (parseSong(text).title || 'liedje').replace(/[\\/:*?"<>|]+/g, '').trim() || 'liedje';
    const url = URL.createObjectURL(new Blob([toChordPro(text,laneChoices().names)], { type: 'text/plain;charset=utf-8' }));
    const link = Object.assign(document.createElement('a'), { href: url, download: `${name}.cho` });
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
    return true;
  }
  if (a === 'cpIn') {
    const inp = Object.assign(document.createElement('input'), { type: 'file', accept: '.cho,.chopro,.chordpro,.crd,.pro,.txt,text/plain' });
    inp.onchange = async () => {
      const f = inp.files?.[0];
      if (!f) return;
      const body = await f.text();
      const cp = EXT.test(f.name) || looksLikeChordPro(body);
      await create(cp ? fromChordPro(body,laneChoices().names) : body);
      toast(cp ? `${f.name} omgezet uit ChordPro.` : `${f.name} geopend.`, 4000, 'nod');
    };
    inp.click();
    return true;
  }
  return false;
}
