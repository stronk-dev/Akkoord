// The row pattern of Instellingen (UX §4ad, U40a): one helper for every
// settings row, group, jump list and the in-page filter. A row is a label
// (left), its current value in plain words (right, muted), then *Wijzigen*
// (which unfolds the editor under the row) or an inline control (a switch or
// a button). Editors stay in the page while folded, so a redraw, the search
// (places.ts land) and a deep link can reach them. Pure HTML builders plus
// small DOM helpers that only touch the document when called.

import { t } from './i18n.ts';
import { icon } from './icons.ts';

// These directions are read on a different device, before sign-in. Use
// the same row and button labels as on the signed-in device.
export const pairRow = {
  id: 'pair',
  group: 'apparaten',
  label: () => t('set.pairRow'),
  action: (key: 'dev' | 'approve') => key === 'dev' ? t('account.signInElsewhere') : t('account.approve'),
} as const;
export function pairPath(key?: 'dev' | 'approve'): string {
  return [t('rail.ik'), t('menu.settings'), t('set.gApparaten'), key ? pairRow.action(key) : pairRow.label()].join(' → ');
}

// The song sheet points to this exact reading mode in Settings.
export function editShapesHint(): string {
  return t('uiLiedjes.jeLeestJeEigenWeergave', {
    reading: t('set.reading'), chords: t('set.readingChords'),
  });
}

/** Where a setting applies (M58, COH-8): this device, your account, a band; none for actions. */
export type Scope = 'device' | 'account' | 'band' | 'none';

export interface Row {
  /** Stable id: the fold state and the filter key. */
  id: string;
  label: string;
  /** Current value, plain words (HTML allowed, already escaped). */
  value?: string;
  /** One short line under the label. */
  hint?: string;
  /** Folded editor: *Wijzigen* (or `more`) unfolds it under the row. */
  editor?: string;
  /** Inline control instead of an editor: a switch or a button. */
  action?: string;
  /** The unfold button's word (*Bekijken* for lists). */
  more?: string;
  /** Extra words for the filter (the place words of the search). */
  words?: string;
  /** Held only on this device (the *dit apparaat* tag). */
  device?: boolean;
  /** Where this setting applies when not the group's (M58): see rowScope. */
  scope?: Scope;
  /** The scope tag's words when not the default (a band's name, *per band*). */
  scopeLabel?: string;
  /** Unfolded on first draw. */
  open?: boolean;
  /** The editor is always shown and is the row's one control: no *Wijzigen* beside it (Thema, Hand). */
  always?: boolean;
  /** Extra attributes on the row element (data-field, id, class). */
  attrs?: string;
  cls?: string;
  /** id on the label (an old anchor: langH, signinH, …). */
  labelId?: string;
  /** A danger row (Ingrijpend). */
  danger?: boolean;
  /** id on the value, for a module that fills it in later. */
  valueId?: string;
}

/** Rows the person unfolded: kept across redraws of the page. */
const opened = new Set<string>();
const closed = new Set<string>();
export const isOpen = (r: Pick<Row, 'id' | 'open'>) => opened.has(r.id) || (!!r.open && !closed.has(r.id));
export function setOpen(id: string, on: boolean) {
  if (on) { opened.add(id); closed.delete(id) } else { opened.delete(id); closed.add(id) }
}

const attr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
const plain = (s: string) => s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();

/** One settings row. */
export function row(r: Row): string {
  const open = !!r.editor && (!!r.always || isOpen(r));
  const scope = r.scope ?? (r.device ? 'device' : '');
  const sc = scope ? ` data-scope="${scope}"${r.scopeLabel ? ` data-scope-label="${attr(r.scopeLabel)}"` : ''}` : '';
  const words = attr([plain(r.label), plain(r.value ?? ''), plain(r.hint ?? ''), r.words ?? ''].join(' '));
  const btn = r.editor && !r.always ? `<button type="button" class="sm srbtn" data-unfold="${attr(r.id)}" aria-expanded="${open}" aria-controls="sre-${attr(r.id)}">${r.more ?? t('set.change')}</button>` : r.action ?? '';
  return `<div class="srow${r.danger ? ' srdanger' : ''}${r.device ? ' local' : ''}${r.cls ? ' ' + r.cls : ''}" data-row="${attr(r.id)}" data-words="${words}"${sc}${r.attrs ? ' ' + r.attrs : ''}>
    <div class="srhead"><span class="srl"><span class="srlab"${r.labelId ? ` id="${r.labelId}"` : ''}>${r.label}</span>${r.hint ? `<span class="small srhint">${r.hint}</span>` : ''}</span>
      <span class="srv"${r.valueId ? ` id="${r.valueId}"` : ''}>${r.value ?? ''}</span><span class="sra">${btn}</span></div>
    ${r.editor ? `<div class="sred" id="sre-${attr(r.id)}"${open ? '' : ' hidden'}>${r.editor}</div>` : ''}</div>`;
}

/** A small heading inside a group (Grepen, Blad, … in Grepen en akkoorden). */
export const sub = (title: string) => `<h4 class="ssub">${title}</h4>`;

export interface Group { id: string; title: string; intro?: string; summary?: string; danger?: boolean; /** The tab that holds it (Ik's Instellingen, P0-30). */ tab?: string;
  /** Where its rows apply unless a row says otherwise (M58), and the tag's words when not the default. */ scope?: Scope; scopeLabel?: string }
export interface SetTab { id: string; label: string; icon: string; danger?: boolean }

/** A group: heading, one-liner, then its rows (body). base is the page of
 *  the groups (Ik's Instellingen, or the band's). */
export function group(g: Group, body: string, attrs = '', base = '/ik/instellingen'): string {
  const sc = g.scope ? ` data-scope="${g.scope}"${g.scopeLabel ? ` data-scope-label="${attr(g.scopeLabel)}"` : ''}` : '';
  return `<section class="sgroup${g.danger ? ' sgdanger' : ''}" data-group="${g.id}"${g.tab ? ` data-settab="${g.tab}"` : ''}${sc}${attrs ? ' ' + attrs : ''}>
    <h3 class="sgh"><a class="sgback" href="${base}" data-jump="" aria-label="${attr(t('set.backToAll'))}">${icon('back')}</a><span>${g.title}</span></h3>
    ${g.intro ? `<p class="small sgi">${g.intro}</p>` : ''}${body}</section>`;
}

/** The jump list: one link per group; on a phone the list of groups itself. */
export function jumpList(groups: Group[], base = '/ik/instellingen'): string {
  return groups.map(g => `<a href="${base}#${g.id}" data-jump="${g.id}"${g.tab ? ` data-settab="${g.tab}"` : ''}${g.danger ? ' class="jdanger"' : ''}><span class="jt">${g.title}</span>${g.summary ? `<span class="small js">${g.summary}</span>` : ''}${icon('right')}</a>`).join('');
}

/** The tabs over the groups (Ik's Instellingen): one link each, its address the tab's id. */
export function tabStrip(tabs: SetTab[], label: string, base = '/ik/instellingen'): string {
  return `<nav class="tabs iksettabs" id="ikSetTabs" aria-label="${attr(label)}">${tabs.map(x =>
    `<a href="${base}#${x.id}" data-settab="${x.id}"${x.danger ? ' class="tdanger"' : ''}>${icon(x.icon)} ${x.label}</a>`).join('')}</nav>`;
}

/** Show one tab of a tabbed settings page: its groups, its jump links, the tab lit. */
export function showSetTab(set: HTMLElement, tab: string) {
  set.dataset.tab = tab;
  let n = 0;
  for (const g of set.querySelectorAll<HTMLElement>('.sgroup[data-settab]')) { const off = g.dataset.settab !== tab; g.classList.toggle('sgoff', off); if (!off) n++ }
  set.classList.toggle('sgone', n < 2);
  for (const a of set.querySelectorAll<HTMLElement>('.ikjump a[data-settab]')) a.classList.toggle('jo', a.dataset.settab !== tab);
  for (const a of set.querySelectorAll<HTMLElement>('.iksettabs a[data-settab]')) {
    const on = a.dataset.settab === tab; a.classList.toggle('on', on); if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
}

/** Filter words: lower case, no accents, letters and digits only. */
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
/** Every typed word appears in the row's words. */
export function matches(words: string, term: string): boolean {
  const want = fold(term).split(' ').filter(Boolean);
  if (!want.length) return true;
  const have = fold(words);
  return want.every(w => have.includes(w));
}

// ---------- where a setting applies (M58, COH-8) ----------
/** The row's own scope first, then this device when it is set only here, then its group's. */
export function rowScope(own: string | undefined, local: boolean, groupScope: string | undefined): Scope {
  return (own || (local ? 'device' : groupScope) || 'none') as Scope;
}
const SCOPE_ICON: Record<Scope, string> = { device: 'device', account: 'user', band: 'users', none: '' };
/** The tag after a row's label: an icon and the words (dit apparaat, je account, the band's name). */
export function scopeTagHtml(scope: Scope, label: string): string {
  return scope === 'none' || !label ? '' : `<b class="scopetag" data-s="${scope}">${icon(SCOPE_ICON[scope])} ${attr(label)}</b>`;
}
/** The filter typed exactly the device tag's words: show what applies only here (Ik's Alleen hier anders). */
export const isScopeTerm = (term: string, words: string) => !!fold(term) && fold(term) === fold(words);
/** A top-level row's scope, from its own attributes and its group's. */
export function scopeOf(r: HTMLElement): Scope {
  return rowScope(r.dataset.scope, r.classList.contains('local'), r.closest<HTMLElement>('.sgroup')?.dataset.scope);
}
/** Put (or refresh) the scope tag on every top-level row under root. label gives the words for a scope
 *  when neither the row nor its group names them. Danger rows are actions and get none. Idempotent, so a
 *  MutationObserver may call it after any redraw (watchScopes). */
export function tagScopes(root: HTMLElement, label: (s: Scope) => string) {
  for (const r of root.querySelectorAll<HTMLElement>('.srow')) {
    if (r.parentElement?.closest('.srow')) continue;
    const s = r.classList.contains('srdanger') ? 'none' : scopeOf(r);
    const g = r.closest<HTMLElement>('.sgroup');
    const words = s === 'none' ? '' : r.dataset.scopeLabel || (g?.dataset.scope === s ? g.dataset.scopeLabel : '') || label(s);
    const lab = r.querySelector<HTMLElement>(':scope > .srhead .srlab');
    const old = r.querySelector<HTMLElement>(':scope > .srhead .scopetag');
    // Compare the facts, not the markup (the browser serialises the icon differently): no change, no mutation.
    if (old ? old.dataset.s === s && old.textContent!.trim() === words.trim() : s === 'none' || !words) continue;
    old?.remove();
    const html = scopeTagHtml(s, words);
    if (html && lab) lab.insertAdjacentHTML('afterend', html);
  }
}
/** Keep the tags on rows that modules draw later or redraw (account, privacy, reminders, …). */
export function watchScopes(root: HTMLElement, label: (s: Scope) => string): MutationObserver | null {
  if (typeof MutationObserver === 'undefined') return null;
  let queued = false;
  const run = () => { queued = false; tagScopes(root, label) };
  const mo = new MutationObserver(() => { if (!queued) { queued = true; queueMicrotask(run) } });
  mo.observe(root, { childList: true, subtree: true });
  run();
  return mo;
}

/** Narrow root to the rows matching term (headings kept); the number shown.
 *  pick, when given, decides instead of the words (the scope view). */
export function filterRows(root: HTMLElement, term: string, pick?: (r: HTMLElement) => boolean): number {
  let shown = 0;
  for (const g of root.querySelectorAll<HTMLElement>('.sgroup')) {
    let inGroup = 0;
    // A row inside another row's editor counts with its outer row.
    for (const r of g.querySelectorAll<HTMLElement>('.srow')) {
      if (r.parentElement?.closest('.srow')) continue;
      const hit = pick ? pick(r) : matches(r.dataset.words ?? '', term);
      r.classList.toggle('srmiss', !hit);
      if (hit) inGroup++;
    }
    for (const h of g.querySelectorAll<HTMLElement>('.ssub')) {
      let n = h.nextElementSibling, any = false;
      while (n && !n.classList.contains('ssub')) { if (n.classList.contains('srow') && !n.classList.contains('srmiss')) any = true; n = n.nextElementSibling }
      h.classList.toggle('srmiss', !any && !!term.trim());
    }
    g.classList.toggle('sgmiss', !inGroup && !!term.trim());
    shown += inGroup;
  }
  root.classList.toggle('filtering', !!term.trim());
  return shown;
}

/** Unfold (or fold) the row of a [data-unfold] button. */
export function toggleRow(b: HTMLElement, force?: boolean) {
  const id = b.dataset.unfold!, r = b.closest<HTMLElement>('.srow'), ed = r?.querySelector<HTMLElement>(':scope > .sred');
  if (!ed) return;
  const on = force ?? ed.hidden;
  ed.hidden = !on;
  b.setAttribute('aria-expanded', String(on));
  setOpen(id, on);
}

/** Make el visible: open its group (its tab, or a page of its own on a phone) and
 *  unfold every folded row around it. */
export function reveal(el: Element | null) {
  const g = el?.closest<HTMLElement>('.sgroup'), set = el?.closest<HTMLElement>('.ikset');
  if (g && set?.classList.contains('tabbed') && g.dataset.settab && g.dataset.settab !== set.dataset.tab) showSetTab(set, g.dataset.settab);
  if (g && set && set.dataset.at !== g.dataset.group) {
    set.dataset.at = g.dataset.group ?? '';
    for (const x of set.querySelectorAll<HTMLElement>('.sgroup')) x.classList.toggle('sgat', x === g);
  }
  for (let e = el?.closest<HTMLElement>('.sred[hidden]'); e; e = e.parentElement?.closest<HTMLElement>('.sred[hidden]') ?? null) {
    const b = e.parentElement?.querySelector<HTMLElement>(':scope > .srhead [data-unfold]');
    if (b) toggleRow(b, true); else e.hidden = false;
  }
}

/** A switch (an on/off row's inline control). */
export const toggle = (id: string, on: boolean, label: string, more = '') =>
  `<label class="sw"><input type="checkbox" role="switch" id="${id}"${on ? ' checked' : ''}${more ? ' ' + more : ''}><span class="swk" aria-hidden="true"></span><span class="vh">${label}</span></label>`;

let styled = false;
export function settingsCss() {
  if (styled || typeof document === 'undefined') return;
  styled = true;
  const s = document.createElement('style');
  s.textContent = `
.ikset{display:grid;gap:10px}
.iksethead{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;justify-content:space-between}
.iksethead input{flex:1 1 220px;max-width:340px}
.iksetbody{display:grid;grid-template-columns:190px minmax(0,1fr);gap:0 22px;align-items:start}
.ikjump{position:sticky;top:0;display:grid;gap:1px;padding:4px 0}
.ikjump a{display:flex;align-items:center;gap:6px;min-height:34px;padding:4px 10px;border-radius:8px;color:var(--ink);text-decoration:none;font-size:14px}
.ikjump a .js,.ikjump a>.ic{display:none}
.ikjump a:hover{background:var(--card)}
.ikjump a.on{background:var(--card);font-weight:600;box-shadow:inset 3px 0 0 var(--ink)}
.ikjump a.jdanger{margin-top:8px;color:light-dark(#a11e18,#ff9789)}
.ikgroups{display:grid;gap:22px;min-width:0}
.sgroup{scroll-margin-top:8px;min-width:0}
.sgroup>.sgh{display:flex;align-items:center;gap:6px;font-size:17px;margin:0 0 2px}
.sgroup>.sgi{margin:0 0 6px}
.sgback{display:none}
.sgdanger{border-top:2px solid light-dark(#e8c4bd,#5a2a24);padding-top:14px}
.sgdanger>.sgh{color:light-dark(#a11e18,#ff9789)}
.ssub{font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut);margin:14px 0 2px}
.srow{border-bottom:1px solid var(--line);min-width:0}
.srow.local{border-left:3px solid var(--sup);padding-left:9px}
.srhead{display:grid;grid-template-columns:minmax(0,1.1fr) minmax(0,1fr) auto;gap:4px 12px;align-items:center;min-height:48px;padding:6px 0}
.srl{display:grid;gap:1px;min-width:0}.srlab{font-weight:500;overflow-wrap:anywhere}
.srl .scopetag{justify-self:start;display:inline-flex;align-items:center;gap:4px;font-size:12px;font-weight:500;color:var(--mut);line-height:1.3;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.srl .scopetag .ic{width:13px;height:13px;flex:none}
.srl .scopetag[data-s=device]{color:light-dark(#6b4a00,#e8c27a)}
.srv{color:var(--mut);font-size:14px;overflow-wrap:anywhere;min-width:0}
.sra{display:flex;gap:6px;justify-content:flex-end;flex-wrap:wrap}
.sred{padding:2px 0 14px;display:grid;gap:8px;min-width:0}
.sred>.field:first-child{margin-top:0}
/* A choice never clips its words: the segments wrap onto a second line when the row is too narrow. */
.sred .seg{flex-wrap:wrap;max-width:100%}
.sred .seg button{flex:none;max-width:100%;white-space:normal}
.sra .seg button{flex:none;min-width:44px}
.srdanger .srlab{color:light-dark(#a11e18,#ff9789)}
.srmiss,.sgmiss{display:none!important}
.sw{position:relative;display:inline-flex;align-items:center;min-height:38px;cursor:pointer}
.sw input{position:absolute;opacity:0;width:44px;height:26px;margin:0;cursor:pointer}
.swk{width:44px;height:26px;border-radius:13px;background:var(--line);position:relative;transition:background .15s}
.swk::after{content:"";position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:var(--bg);box-shadow:0 1px 2px #0004;transition:transform .15s}
.sw input:checked+.swk{background:var(--action)}.sw input:checked+.swk::after{transform:translateX(18px)}
.sw input:focus-visible+.swk{outline:3px solid var(--sup);outline-offset:2px}
.sw input:disabled+.swk{opacity:.5}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.ikset .snone{padding:10px 0}
.ikset.filtering .ikjump{visibility:hidden}
/* Tabs over the groups (Ik's Instellingen): one tab's groups at a time; the filter searches all.
   Four equal columns that wrap their words, so every label shows in every language. */
.iksettabs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));overflow:visible;mask-image:none;-webkit-mask-image:none}
.iksettabs a{min-height:44px;justify-content:center;text-align:center;white-space:normal;overflow-wrap:anywhere;padding:6px 8px}
.iksettabs a.tdanger{color:light-dark(#a11e18,#ff9789)}
.iksettabs a.tdanger.on{border-bottom-color:currentColor}
.ikset.filtering .iksettabs a.on{color:var(--mut);border-bottom-color:transparent}
.ikset.tabbed:not(.filtering) .sgroup.sgoff{display:none}
.ikset.tabbed .ikjump a.jo{display:none}
.ikset.tabbed.sgone:not(.filtering) .iksetbody{grid-template-columns:minmax(0,1fr)}
.ikset.tabbed.sgone:not(.filtering) .ikjump{display:none}
/* Changes to the action label must not move the value column between
   neighbouring account or preference rows. Both sign-in options remain
   in reading order when there is room to compare them side by side. */
#ikGroups{container:settings-groups / inline-size}
@container settings-groups (min-width:820px){
  #ikGroups .srhead{grid-template-columns:minmax(0,42%) minmax(0,1fr) fit-content(40%)}
  #ikGroups .srow.local .srhead{grid-template-columns:minmax(0,calc(42% - 7px)) minmax(0,1fr) fit-content(40%)}
  #ikGroups #aSignin{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.3fr);gap:12px}
  #ikGroups #aSignin>.accountBox{align-content:start;margin:0}
  #ikGroups #aSignin>:is(#accountRecoveryGuide,#secList){grid-column:1/-1}
  #ikGroups #pwForm .field-pair{align-items:end}
  #ikGroups #pwForm input:not([type=checkbox]){min-height:44px}
}
@media (max-width:700px){
  .iksetbody{grid-template-columns:minmax(0,1fr)}
  .ikjump{position:static;gap:0}
  .ikjump a{display:grid;grid-template-columns:minmax(0,1fr) auto;min-height:56px;border-bottom:1px solid var(--line);border-radius:0;padding:6px 2px}
  .ikjump a .jt{font-weight:600}.ikjump a .js{display:block;grid-column:1}.ikjump a>.ic{display:block;grid-row:1/span 2;grid-column:2;width:18px;height:18px;color:var(--mut)}
  .ikjump a.on{box-shadow:none;background:none}
  .ikset:not(.filtering)[data-at=""] .ikgroups{display:none}
  .ikset:not(.filtering):not([data-at=""]) .ikjump{display:none}
  .ikset:not(.filtering):not([data-at=""]) .sgroup:not(.sgat){display:none}
  .ikset.filtering .ikjump{display:none}
  .ikset:not(.filtering) .sgback{display:inline-flex;align-items:center;min-height:44px;min-width:44px;margin-inline-start:-10px;padding-inline-start:10px;color:var(--ink)}
  .iksethead input{min-height:44px}
  .srhead{grid-template-columns:minmax(0,1fr) auto;min-height:44px}
  .srv{grid-column:1;grid-row:2;font-size:13px}
  .sra{grid-column:2;grid-row:1/span 2}
  .sgdanger{border-top:0;padding-top:0}
  .iksettabs{grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;border:0}
  .iksettabs a{border:1px solid var(--line);border-radius:10px;margin:0;padding:4px 8px}
  .iksettabs a.on{border-color:currentColor;background:var(--card)}
  .ikset.tabbed .ikjump{display:none}
  .ikset.tabbed:not(.filtering)[data-at] .ikgroups{display:grid}
  .ikset.tabbed:not(.filtering):not([data-at=""]) .sgroup:not(.sgat):not(.sgoff){display:block}
  .ikset.tabbed:not(.filtering) .sgback{display:none}
}
@media (pointer:coarse){.ikset:not(.filtering) .sgback{min-height:44px;min-width:44px}.iksethead input{min-height:44px}.srhead{min-height:44px}} /* COH-12: the same targets for a finger at any width */`;
  document.head.append(s);
}
