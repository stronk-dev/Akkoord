import { t, locale } from './i18n.ts';
// One mention field for every band composer whose text the server reads for
// mentions (F25): the conversation composer and its edit box (Overleg,
// Gesprekken, topics, pleinen) and recording and take comments. Typing "@"
// (or the @ button) opens a picker of exactly the people the server would
// tell; arrows, Enter or Tab pick, Escape closes, a tap picks. A chosen name
// is highlighted inside the field before saving (a tinted layer over the
// textarea, the same rule as the server's store.Mentions via findMentions),
// and a line under the field says who is tagged. The text stays plain: the
// highlight is derived from the text and the people, never stored.

import { avatar } from './avatar.ts';
import { findMentions, mentionQuery, mentionMatches, escText } from './convtext.ts';

export interface MentionPerson { id: number; name: string; band?: string; avatar?: number }
export interface MentionOpts {
  /** Who may be tagged here: the people the server would notify. */
  people: () => Promise<MentionPerson[]>;
  /** The writer, left out of the picker and never tinted as tagged. */
  me?: () => number;
  /** An edit box: the server sends no notice for an edit, and the picker says so. */
  edit?: boolean;
  /** Where the "Je noemt …" line goes; by default right after the field. */
  who?: HTMLElement | null;
  /** The box the picker sits against (positioned); by default the field. The
   *  chat composer passes its whole box, so the list never covers the toolbar. */
  anchor?: HTMLElement | null;
}
export interface MentionField { readonly ta: HTMLTextAreaElement; refresh(): void; start(): void; close(): void; isOpen(): boolean }

const fields = new WeakMap<HTMLTextAreaElement, Field>();
const auto: { sel: string; opts: (ta: HTMLTextAreaElement) => MentionOpts }[] = [];
let serial = 0, styled = false, hooked = false;

/** The @ button beside a composer; it types the "@" and opens the picker. */
export function mentionButton(cls = '', labelled = false): string {
  const label = escText(t('mention.button'));
  return labelled ? `<button type="button" class="mfbtn${cls ? ' ' + cls : ''}" data-mfat><b aria-hidden="true">@</b> ${label}</button>`
    : `<button type="button" class="mfbtn${cls ? ' ' + cls : ''}" data-mfat aria-label="${label}" data-tip="${label}">@</button>`;
}
/** A textarea's markup inside the field's wrapper (so attaching moves nothing). */
export const mentionWrap = (textarea: string) => `<span class="mfw">${textarea}</span>`;

/** Attach the field to a textarea (once; later calls return the same field). */
export function mentionField(ta: HTMLTextAreaElement, opts: MentionOpts): MentionField {
  const had = fields.get(ta);
  if (had) return had;
  const f = new Field(ta, opts);
  fields.set(ta, f);
  return f;
}
/** Attach to every textarea matching sel when it first gets focus (lists that redraw their forms). */
export function mentionAuto(sel: string, opts: (ta: HTMLTextAreaElement) => MentionOpts) {
  auto.push({ sel, opts });
  hook();
}
export const fieldOf = (ta: HTMLTextAreaElement | null | undefined) => ta ? fields.get(ta) : undefined;

function hook() {
  if (hooked) return;
  hooked = true;
  document.addEventListener('focusin', e => {
    const ta = e.target;
    if (!(ta instanceof HTMLTextAreaElement) || fields.has(ta)) return;
    const a = auto.find(x => ta.matches(x.sel));
    if (a) mentionField(ta, a.opts(ta));
  });
  document.addEventListener('click', e => {
    const b = (e.target as Element | null)?.closest?.('[data-mfat]');
    if (!b) return;
    e.preventDefault();
    const scope = b.closest('form') ?? b.parentElement;
    const ta = scope?.querySelector<HTMLTextAreaElement>('textarea');
    if (!ta) return;
    ta.focus(); // attaches an automatic field
    fields.get(ta)?.start();
  });
}

function style() {
  if (styled) return;
  styled = true;
  document.head.append(Object.assign(document.createElement('style'), { id: 'mfCss', textContent: MENTION_CSS }));
}

type Pick = { start: number; q: string; list: MentionPerson[]; i: number };

class Field implements MentionField {
  ta: HTMLTextAreaElement;
  o: MentionOpts;
  wrap: HTMLElement;
  layer: HTMLElement;
  box: HTMLElement;
  anchor: HTMLElement;
  who: HTMLElement;
  id = `mf${++serial}`;
  people: MentionPerson[] | null = null;
  loading: Promise<MentionPerson[]> | null = null;
  pick: Pick | null = null;
  quiet = false;
  stamp = 0;

  constructor(ta: HTMLTextAreaElement, o: MentionOpts) {
    style(); hook();
    this.ta = ta; this.o = o;
    let wrap = ta.parentElement;
    if (!wrap?.classList.contains('mfw')) {
      // Wrap without losing focus or the caret.
      const had = document.activeElement === ta, s = ta.selectionStart, e = ta.selectionEnd;
      wrap = document.createElement('span');
      wrap.className = 'mfw';
      ta.before(wrap); wrap.append(ta);
      if (had) { ta.focus(); ta.setSelectionRange(s, e) }
    }
    this.wrap = wrap;
    this.layer = Object.assign(document.createElement('div'), { className: 'mfbd' });
    this.layer.setAttribute('aria-hidden', 'true');
    this.box = Object.assign(document.createElement('div'), { className: 'pop mfpick', id: this.id, hidden: true });
    this.box.setAttribute('role', 'listbox');
    this.box.setAttribute('aria-label', t('mention.button'));
    this.anchor = o.anchor ?? wrap;
    wrap.append(this.layer);
    this.anchor.append(this.box);
    this.who = o.who ?? Object.assign(document.createElement('p'), { className: 'mfwho small' });
    this.who.classList.add('mfwho');
    this.who.hidden = true;
    this.who.setAttribute('aria-live', 'polite');
    if (!o.who) wrap.after(this.who);
    ta.setAttribute('aria-autocomplete', 'list');
    ta.setAttribute('aria-controls', this.id);
    ta.setAttribute('aria-expanded', 'false');
    ta.addEventListener('input', () => { this.paint(); if (this.quiet) { this.quiet = false; this.close(); return } void this.query() });
    ta.addEventListener('keydown', e => this.keys(e), true); // before the composer's own keys
    ta.addEventListener('scroll', () => { this.layer.scrollTop = ta.scrollTop });
    ta.addEventListener('click', () => { if (this.pick) void this.query() });
    ta.addEventListener('focus', () => { void this.load() });
    ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta && !this.box.contains(document.activeElement)) this.close() }, 150));
    this.box.addEventListener('mousedown', e => e.preventDefault()); // keep the caret in the field
    this.box.addEventListener('click', e => {
      const b = (e.target as Element).closest<HTMLElement>('[data-mfpick]');
      if (b) this.choose(+b.dataset.mfpick!);
    });
    if ('ResizeObserver' in window) new ResizeObserver(() => this.place()).observe(ta);
    void this.load();
    this.paint();
  }

  load(): Promise<MentionPerson[]> {
    if (this.people) return Promise.resolve(this.people);
    this.loading ??= this.o.people().catch(() => [] as MentionPerson[]).then(ps => { this.people = ps; this.paint(); return ps });
    return this.loading;
  }

  isOpen() { return !!this.pick }
  refresh() { this.paint(); if (!this.ta.value) this.close() }

  /** The tinted layer over the field and the line under it. */
  paint() {
    this.place();
    const text = this.ta.value, ms = this.people ? findMentions(text, this.people) : [];
    this.layer.innerHTML = highlightHtml(text, ms);
    this.layer.scrollTop = this.ta.scrollTop;
    const me = this.o.me?.() ?? 0, names = [...new Map(ms.filter(m => m.id !== me).map(m => [m.id, this.people!.find(p => p.id === m.id)!.name])).values()];
    this.who.hidden = !names.length;
    this.who.innerHTML = names.length ? escText(t('mention.who', { names: '\u0000' })).replace('\u0000', listNames(names)) : '';
  }

  /** The layer covers the textarea's box exactly (without its scrollbar). */
  place() {
    const ta = this.ta, cs = getComputedStyle(ta), l = this.layer.style;
    for (const k of ['fontFamily', 'fontSize', 'fontWeight', 'fontStyle', 'letterSpacing', 'lineHeight', 'wordSpacing', 'textIndent', 'textTransform', 'tabSize', 'paddingTop', 'paddingRight', 'paddingBottom', 'paddingLeft', 'borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth', 'borderRadius', 'boxSizing', 'direction', 'textAlign'] as const) l[k] = cs[k] as string;
    const bl = parseFloat(cs.borderLeftWidth) || 0, br = parseFloat(cs.borderRightWidth) || 0;
    l.left = ta.offsetLeft + 'px'; l.top = ta.offsetTop + 'px';
    l.width = (ta.clientWidth + bl + br) + 'px'; l.height = ta.offsetHeight + 'px';
  }

  async query() {
    const ta = this.ta, caret = ta.selectionStart ?? ta.value.length, stamp = ++this.stamp;
    const q = ta.selectionStart === ta.selectionEnd ? mentionQuery(ta.value, caret) : null;
    if (!q) { this.close(); return }
    const ps = await this.load();
    if (stamp !== this.stamp) return;
    const me = this.o.me?.() ?? 0, list = mentionMatches(ps.filter(p => p.id !== me), q.q, 8);
    // A finished name and a space, or a name nobody has with a space: done, no list.
    if (!list.length && (/\s/.test(q.q) || !ps.some(p => p.id !== me))) { this.close(); return }
    this.pick = { ...q, list, i: 0 };
    this.draw();
  }

  draw() {
    const p = this.pick, ta = this.ta, box = this.box;
    if (!p) { box.hidden = true; box.innerHTML = ''; ta.setAttribute('aria-expanded', 'false'); ta.removeAttribute('aria-activedescendant'); return }
    box.innerHTML = `<div class="mfcap" role="presentation">${escText(t(this.o.edit ? 'mention.captionEdit' : 'mention.caption'))}</div>`
      + (p.list.length ? p.list.map((x, i) => `<button type="button" tabindex="-1" role="option" id="${this.id}-${i}" class="${i === p.i ? 'on' : ''}" aria-selected="${i === p.i}" data-mfpick="${i}">${avatar(x, 22)}<span>${escText(x.name)}</span>${x.band ? ` <span class="small">${escText(x.band)}</span>` : ''}</button>`).join('')
        : `<div class="mfnone small" role="presentation">${escText(t('mention.none', { q: p.q }))}</div>`);
    box.hidden = false;
    // Above the field when there is no room below (the chat composer sits at the bottom).
    const r = this.anchor.getBoundingClientRect();
    box.classList.toggle('up', innerHeight - r.bottom < Math.min(box.offsetHeight + 12, 300) && r.top > innerHeight - r.bottom);
    ta.setAttribute('aria-expanded', 'true');
    if (p.list.length) ta.setAttribute('aria-activedescendant', `${this.id}-${p.i}`); else ta.removeAttribute('aria-activedescendant');
  }

  close() { this.stamp++; if (this.pick || !this.box.hidden) { this.pick = null; this.draw() } }

  keys(e: KeyboardEvent) {
    const p = this.pick;
    if (!p || e.isComposing) return;
    const stop = () => { e.preventDefault(); e.stopImmediatePropagation() };
    if (e.key === 'Escape') { stop(); this.close(); return }
    if (!p.list.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { stop(); p.i = (p.i + (e.key === 'ArrowDown' ? 1 : p.list.length - 1)) % p.list.length; this.draw(); return }
    if ((e.key === 'Enter' && !e.shiftKey) || (e.key === 'Tab' && !e.shiftKey)) { stop(); this.choose(p.i) }
  }

  /** Put "@Name " in place of what was typed, through the editing command so undo works. */
  choose(i: number) {
    const p = this.pick, ta = this.ta;
    if (!p || !p.list[i]) return;
    const end = p.start + 1 + p.q.length, ins = '@' + p.list[i].name + ' ';
    ta.focus();
    ta.setSelectionRange(p.start, end);
    this.quiet = true;
    if (!document.execCommand?.('insertText', false, ins)) {
      ta.setRangeText(ins, p.start, end, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
    this.quiet = false;
    this.close();
    this.paint();
  }

  /** The @ button: type an "@" at the caret (after a space when needed) and open the picker. */
  start() {
    const ta = this.ta, s = ta.selectionStart ?? ta.value.length, e = ta.selectionEnd ?? s;
    const ins = (s > 0 && !/\s/.test(ta.value[s - 1]) ? ' ' : '') + '@';
    ta.focus();
    ta.setSelectionRange(s, e);
    if (!document.execCommand?.('insertText', false, ins)) {
      ta.setRangeText(ins, s, e, 'end');
      ta.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
}

/** The field's text as escaped HTML with each mention marked; a zero-width
 *  space keeps a trailing line break as tall as in the textarea. */
export function highlightHtml(text: string, ms: { start: number; end: number }[]): string {
  let html = '', at = 0;
  for (const m of ms) { html += escText(text.slice(at, m.start)) + `<mark class="mfat">${escText(text.slice(m.start, m.end))}</mark>`; at = m.end }
  return html + escText(text.slice(at)) + '\u200b';
}

function listNames(names: string[]): string {
  const bold = names.map(n => `<b>${escText(n)}</b>`);
  try { return new Intl.ListFormat(locale(), { type: 'conjunction' }).formatToParts(names).map(x => x.type === 'element' ? bold[names.indexOf(x.value)] : escText(x.value)).join('') }
  catch { return bold.join(', ') }
}

export const MENTION_CSS = `
.mfw{position:relative;display:block;min-width:0}
.cvta>.mfw{flex:1}
.mfbd{position:absolute;pointer-events:none;overflow:hidden;margin:0;color:transparent;white-space:pre-wrap;overflow-wrap:break-word;word-break:normal;border-style:solid;border-color:transparent;background:none;z-index:1}
.mfbd mark.mfat{color:transparent;background:color-mix(in srgb,var(--sup) 26%,transparent);border-radius:4px;box-shadow:0 0 0 1px color-mix(in srgb,var(--sup) 55%,transparent)}
.mfpick{position:absolute;left:4px;top:100%;margin-top:4px;z-index:6;min-width:220px;max-width:min(340px,calc(100vw - 24px));max-height:300px;overflow:auto;display:grid;gap:2px;padding:4px}
.mfpick.up{top:auto;bottom:100%;margin:0 0 4px}
.mfpick [role=option]{display:flex;gap:8px;align-items:center;justify-content:flex-start;text-align:left;min-height:38px;border-color:transparent;background:none}
.mfpick [role=option]:hover{background:var(--bg)}
.mfpick [role=option].on{background:var(--bg);color:var(--ink);border-color:var(--sup);outline:1px solid var(--sup)}
.mfcap{font-size:12px;color:var(--mut);padding:2px 6px 4px;border-bottom:1px solid var(--line);margin-bottom:2px}
.mfnone{padding:6px}
.mfwho{margin:2px 2px 0;font-size:12px;color:var(--mut)}.mfwho b{color:var(--sup);font-weight:600}
.mfbtn{font-weight:700}.mfbtn b{font-weight:800}`;
