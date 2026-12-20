// ChordPro in the songs screen: offer to convert a ChordPro paste, download a
// song as .cho, open a ChordPro (or plain text) file as a new song.
import { fromChordPro, toChordPro, looksLikeChordPro } from '../song/chordpro.ts';
import { parseSong } from '../song/parse.ts';
import { NEW_SONG } from '../song/edit.ts';
import { $, toast, laneChoices } from './core.ts';
import { icon } from './icons.ts';

const EXT = /\.(?:cho|chopro|chordpro|crd|pro)$/i;

/** Pasting ChordPro into an empty editor (or over the template / everything) shows a banner that converts it. */
export function bindChordProPaste(ta: HTMLTextAreaElement) {
  let bar: HTMLElement | null = null, pasted = '';
  const hide = () => { if (bar) bar.hidden = true; pasted = '' };
  ta.addEventListener('paste', e => {
    const text = (e.clipboardData?.getData('text/plain') ?? '').replace(/\r\n?/g, '\n');
    const before = ta.value.trim();
    const fresh = !before || before === NEW_SONG.trim() || (ta.selectionStart === 0 && ta.selectionEnd === ta.value.length);
    if (!fresh || !looksLikeChordPro(text)) return;
    pasted = text;
    if (!bar) {
      bar = document.createElement('div');
      bar.className = 'banner'; bar.id = 'cpOffer';
      bar.innerHTML = `<span>Dit lijkt ChordPro. Omzetten?</span><span class="row"><button data-cp="yes">${icon('repeat')} Omzetten</button><button data-cp="no">Laten</button></span>`;
      $('conflict').after(bar);
      bar.onclick = ev => {
        const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-cp]');
        if (!b) return;
        if (b.dataset.cp === 'yes' && pasted && ta.value.includes(pasted.trim())) {
          ta.value = fromChordPro(pasted,laneChoices().names);
          ta.dispatchEvent(new Event('input'));
          toast('Omgezet naar Akkoord-tekst.', 4000, 'nod');
        }
        hide();
      };
    }
    // Replace the template instead of pasting into it.
    if (before === NEW_SONG.trim()) { ta.select() }
    bar.hidden = false;
  });
  ta.addEventListener('input', () => { if (pasted && !ta.value.includes(pasted.trim())) hide() });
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
