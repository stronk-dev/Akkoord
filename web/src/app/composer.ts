// One composer field (W37, A1 4C): the field the conversation (conv.ts) writes
// in, for every other place where a member writes words for others: take
// comments, rehearsal notes, a band's channel and its replies, a release's
// responses, the prikbord and the pleinen. Each place gets the same four
// things:
//   - a draft kept on this device (drafts.ts) that a reload, a band switch or
//     a closed tab does not lose, dropped once the words are sent;
//   - @mentions of exactly the people the server tells (mentionfield.ts),
//     only where the place has such people (a band's notes, a take);
//   - its words from the catalogue, in the reader's language;
//   - a field that grows with the text; Enter sends where the place is one
//     line (Shift+Enter, or any Enter on a touch screen, is a new line).
// Deleting what was written goes through undo.ts (Ongedaan maken).
// Who may read what stays the server's decision, per place.

import { esc } from './core.ts';
import { bindDraft, dropDraft, type Kind } from './drafts.ts';
import { mentionField, mentionWrap, fieldOf, type MentionPerson } from './mentionfield.ts';

export interface FieldHtml {
  name?: string; value?: string; placeholder: string; label: string; max: number;
  rows?: number; id?: string; required?: boolean; cls?: string; describedby?: string;
}

/** The field's markup: a textarea inside the mention wrapper (attaching moves nothing). */
export function composerHtml(o: FieldHtml): string {
  return mentionWrap(`<textarea${o.id ? ` id="${esc(o.id)}"` : ''}${o.name ? ` name="${esc(o.name)}"` : ''}${o.cls ? ` class="${esc(o.cls)}"` : ''} rows="${o.rows ?? 1}" maxlength="${o.max}"${o.required ? ' required' : ''} placeholder="${esc(o.placeholder)}" aria-label="${esc(o.label)}"${o.describedby ? ` aria-describedby="${esc(o.describedby)}"` : ''}>${esc(o.value ?? '')}</textarea>`);
}

export interface Bind {
  /** Where the draft lives (drafts.ts): kind, id, and the owner part (this band's member by default). */
  draft?: { kind: Kind; id: string | number; who?: string };
  /** Who may be tagged: the people the server tells. Leave out where nobody is told. */
  people?: () => Promise<MentionPerson[]>;
  me?: () => number;
  /** An edit box: the picker says an edit tells nobody. */
  edit?: boolean;
  /** One-line places: Enter sends the form (not on a touch screen, not while the picker is open). */
  enterSends?: boolean;
}

const touch = () => matchMedia('(pointer:coarse)').matches && !matchMedia('(pointer:fine)').matches;

/** The height of a field that grows with its text, up to 40 % of the view. */
export function grow(ta: HTMLTextAreaElement) {
  ta.style.height = 'auto';
  ta.style.height = Math.min(ta.scrollHeight + 2, Math.round(innerHeight * 0.4)) + 'px';
}

const bound = new WeakSet<HTMLTextAreaElement>();

/** Wire a composer field once: its draft back and kept, mentions, growing, Enter. */
export function bindComposer(ta: HTMLTextAreaElement, o: Bind = {}) {
  if (bound.has(ta)) return;
  bound.add(ta);
  if (o.draft) bindDraft(ta, o.draft.kind, o.draft.id, o.draft.who);
  if (o.people) mentionField(ta, { people: o.people, me: o.me, edit: o.edit });
  if (ta.value) requestAnimationFrame(() => grow(ta));
  ta.addEventListener('input', () => grow(ta));
  // A narrower field (a phone turned, a pane opened) wraps the same words on more lines.
  let width = 0;
  if ('ResizeObserver' in window) new ResizeObserver(() => { if (ta.clientWidth !== width) { width = ta.clientWidth; if (ta.value) grow(ta) } }).observe(ta);
  if (o.enterSends) ta.addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing || e.defaultPrevented || touch() || fieldOf(ta)?.isOpen()) return;
    e.preventDefault();
    if (ta.value.trim()) ta.form?.requestSubmit();
  });
}

/** After sending: the field empty and its draft gone. */
export function sent(ta: HTMLTextAreaElement | null | undefined, draft?: Bind['draft']) {
  if (draft) dropDraft(draft.kind, draft.id, draft.who);
  if (ta) { ta.value = ''; ta.style.height = ''; fieldOf(ta)?.refresh() }
}
