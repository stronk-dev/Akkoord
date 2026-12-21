// One way to name an instrument (J57, Instruments I1): a select grouped by
// family from the one list (music/instruments.ts), names in the interface
// language, and "Andere…" for what the list does not have, typed and
// normalised ("Bassist" becomes basgitaar). A value saved before the list
// existed shows as it was typed until someone picks another. Used by the song
// Bezetting, the Muzikantkaart, the jam, the invallerlijst, the prikbord, the
// departure and Ik → Instellingen (the line-up roles have their own grouped
// select, lineupedit.ts, with the band's roles first).
import { esc } from './core.ts';
import { lang, t } from './i18n.ts';
import { exact, grouped, wordOf, partWord, byId, type Inst } from '../music/instruments.ts';

/** The "Andere…" option's value: a word is trimmed, so none starts with a space. */
export const OTHER = ' andere';
/** An instrument's name in the interface language. */
export const instName = (i: Inst) => t('instrument.' + i.id);
/** A stored word as shown: its instrument's name in the interface language, else as typed. */
export function showInst(word: string): string {
  const h = exact(word);
  return h?.inst ? instName(h.inst) : word;
}

// Preserve the Dutch role as entered (bas, basgitaar) in profiles and
// invitations. Use catalogue names when translating a recognised role.
export const storedInstrument = (word:string) => lang()==='nl' ? word : showInst(word);

export interface PickOpts {
  /** The form field's name. */
  name: string;
  /** The current value (a word, a part word or an id, as `as` says). */
  value?: string;
  /** What the value is: the stored word (default), the part word (roles: bas) or the id (settings). */
  as?: 'word' | 'part' | 'id';
  /** The first option for no instrument ("Kies…"); absent: an instrument must be chosen. */
  empty?: string;
  label?: string;
  /** Only these words or ids (the invallerlijst's list from the server). */
  only?: readonly string[];
  /** Offer Andere… (default true). */
  other?: boolean;
  /** Leave these out (already chosen). */
  without?: readonly string[];
  cls?: string;
}

const valueOf = (i: Inst, as: PickOpts['as']) => as === 'id' ? i.id : as === 'part' ? (i.part ?? i.word) : i.word;

/** The grouped select (and the Andere… box beside it). */
export function instSelect(o: PickOpts): string {
  const as = o.as ?? 'word', cur = o.value ?? '';
  const curInst = as === 'id' ? byId(cur) ?? exact(cur)?.inst : exact(cur)?.inst;
  const curVal = curInst ? valueOf(curInst, as) : cur;
  const ok = (i: Inst) => (!o.only || o.only.includes(valueOf(i, as)) || o.only.includes(i.word)) && !o.without?.includes(valueOf(i, as));
  const groups = grouped().map(([f, list]) => [f, list.filter(ok)] as const).filter(([, l]) => l.length);
  const opt = (i: Inst) => { const v = valueOf(i, as); return `<option value="${esc(v)}"${v === curVal ? ' selected' : ''}>${esc(instName(i))}</option>` };
  return `<span class="instpick${o.cls ? ' ' + o.cls : ''}"><select name="${esc(o.name)}" data-inst${o.label ? ` aria-label="${esc(o.label)}"` : ''}>
    ${o.empty !== undefined ? `<option value=""${cur ? '' : ' selected'}>${esc(o.empty)}</option>` : ''}
    ${groups.map(([f, l]) => `<optgroup label="${esc(t('family.' + f))}">${l.map(opt).join('')}</optgroup>`).join('')}
    ${cur && !curInst ? `<optgroup label="${esc(t('inst.asTyped'))}"><option value="${esc(cur)}" selected>${esc(cur)}</option></optgroup>` : ''}
    ${o.other === false ? '' : `<option value="${OTHER}">${esc(t('inst.other'))}</option>`}
  </select><input class="instother" data-inst-other="${esc(o.name)}" maxlength="40" hidden autocomplete="off" placeholder="${esc(t('inst.otherPh'))}" aria-label="${esc(t('inst.otherLabel'))}"></span>`;
}

/** Options grouped by family for a list of stored words (the server's list:
 *  the prikbord, the invallerlijst); a word the list does not know comes last. */
export function instOptions(words: readonly string[], selected = ''): string {
  const opt = (w: string, label: string) => `<option value="${esc(w)}"${w === selected ? ' selected' : ''}>${esc(label)}</option>`;
  const known = new Set<string>();
  const groups = grouped().map(([f, l]) => {
    const ws = l.filter(i => words.includes(i.word));
    ws.forEach(i => known.add(i.word));
    return ws.length ? `<optgroup label="${esc(t('family.' + f))}">${ws.map(i => opt(i.word, instName(i))).join('')}</optgroup>` : '';
  }).join('');
  const rest = words.filter(w => !known.has(w));
  return groups + (rest.length ? `<optgroup label="${esc(t('inst.asTyped'))}">${rest.map(w => opt(w, w)).join('')}</optgroup>` : '');
}
/** Stored words by family, for checkbox lists: [family name, words]. */
export function instGroups(words: readonly string[]): [string, string[]][] {
  const out: [string, string[]][] = grouped().map(([f, l]) => [t('family.' + f), l.filter(i => words.includes(i.word)).map(i => i.word)] as [string, string[]]).filter(([, l]) => l.length);
  const rest = words.filter(w => !out.some(([, l]) => l.includes(w)));
  return rest.length ? [...out, [t('inst.asTyped'), rest]] : out;
}

/** Show the Andere… box when it is chosen (one listener per root). */
export function wireInst(root: HTMLElement) {
  if (root.dataset.instWired) return;
  root.dataset.instWired = '1';
  root.addEventListener('change', e => {
    const s = e.target as HTMLElement;
    if (!(s instanceof HTMLSelectElement) || !s.matches('[data-inst]')) return;
    const box = s.parentElement?.querySelector<HTMLInputElement>('.instother');
    if (!box) return;
    box.hidden = s.value !== OTHER;
    if (!box.hidden) box.focus();
  });
}

/** The value of a picker: the chosen one, or the typed one normalised by the list ('' when Andere… is empty). */
export function instValue(sel: HTMLSelectElement | null | undefined, as: PickOpts['as'] = 'word'): string {
  if (!sel) return '';
  if (sel.value !== OTHER) return sel.value;
  const typed = sel.parentElement?.querySelector<HTMLInputElement>('.instother')?.value ?? '';
  const h = exact(typed);
  if (h?.inst) return valueOf(h.inst, as);
  return as === 'part' ? partWord(typed) : wordOf(typed);
}

export const INST_CSS = `.instpick{display:flex;flex-wrap:wrap;gap:6px;min-width:0}.instpick select{flex:1 1 12em;min-width:0}.instpick .instother{flex:1 1 12em;min-width:0}`;
let styled = false;
/** Add the picker's styles once. */
export function instStyle() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  document.head.append(Object.assign(document.createElement('style'), { textContent: INST_CSS }));
}
