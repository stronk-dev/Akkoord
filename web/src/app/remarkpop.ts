import { isPhone } from './widths.ts';
import { t as uiText, uiAttribute } from './i18n.ts';
// Talking at the words (G25 B5, DESIGN §4f, UX §4bc): select a word or a few
// in the render and a small bar offers Opmerking (and Kanttekening); the mark
// is drawn dashed at once and a popover beside it takes the remark. Tapping a
// mark's written line opens the same popover with the thread: replies, a
// one-line Reageer, Speel hier (a take's stretch loops until stopped, Q4),
// Klaar with Ongedaan maken, and Op het blad zetten (the band's agreement as a
// kanttekening over its lines, one revision, which closes the remark). On
// Podium the popover is read only. The head's Opmerkingen list finds every
// remark: open on the sheet, without a place (a take's time, Plek kwijt), and
// Klaar. Posting never moves the reader's place (G25 §4.4): nothing scrolls,
// except on a phone just enough to show a popover beside its line.
// In Bewerken (Tekst, G25 B6) the editor is a third root: its written lines
// open the same popover, and a selection in the textarea shows the same bar.

import { $, api, app, esc, menu, toast, undoToast, type CtxItem } from './core.ts';
import { icon } from './icons.ts';
import { loopTake } from './recordings.ts';
import { playRef } from './follow.ts';
import { addKant, sectionRange, sheetLineCount } from '../song/kant.ts';
import { kantRows, placeOf, type Place, type RemarkAnchor, type TextAnchor } from '../song/remarkanchor.ts';
import { rolesOf, onRoles } from './remarkroles.ts';
import { roleChipHtml, roleKey } from './rolelanes.ts';
import { parseSong } from '../song/parse.ts';
import { colAt, forMe, layerOf, lineText, loadRemarks, onRemarks, placeOn, remarkDraft, remarkInk, setDraft, setLitRemark, settleRemark, surfaceOf, textHost, textNote, textSelection, wholeWords, type Remark, type RemarkCtx } from './remarkmarks.ts';

export interface RemarkHost {
  /** The rendered sheet of the song page. */
  box: HTMLElement;
  /** The song page as a surface; null when nothing can be said on it (no band song, an old version). */
  ctx(): RemarkCtx | null;
  /** '' when a kanttekening may be written into the band's text now, else why not. */
  kantLock(): string;
  /** Write the band's text and save it now: the new revision, or null when it did not save. */
  promote(next: string): Promise<number | null>;
  /** Start a margin note over the sheet lines from row to `to` (kantbar.ts): aud band for the
   *  band's kanttekening, me for Mijn notitie (W30). */
  kant(row: number, o?: { to?: number; aud?: 'me' | 'band' }): void;
  /** Whether my own notes can be kept on this song now (Mijn notitie in the selection bar). */
  ownable?(): boolean;
  /** Busy with the pen, an editor tool or a menu: no selection bar. */
  busy(): boolean;
}

const CSS = `
#rmSel{position:fixed;z-index:61;display:flex;gap:2px;padding:4px;border-radius:12px;background:var(--ink,#141210);color:var(--bg,#fff);box-shadow:0 4px 14px #0004}
#rmSel[hidden]{display:none}
#rmSel button{display:inline-flex;align-items:center;gap:6px;min-height:40px;padding:0 12px;border:0;border-radius:9px;background:transparent;color:inherit;font:600 14px/1 Inter,system-ui,sans-serif}
#rmSel button:hover,#rmSel button:focus-visible{background:color-mix(in srgb,var(--bg,#fff) 16%,transparent)}
#rmSel svg{width:16px;height:16px}
@media(max-width:480px){#rmSel button{padding:0 8px;gap:4px}#rmSel button svg{display:none}}
#rmPop{position:fixed;z-index:62;width:320px;max-width:calc(100vw - 16px);max-height:min(70vh,520px);overflow:auto;padding:10px 12px 12px;border-radius:12px;background:var(--bg,#fff);color:var(--ink,#141210);border:1px solid var(--line);box-shadow:0 8px 24px #0003;font:14px/1.4 Inter,system-ui,sans-serif}
#rmPop[hidden]{display:none}
#rmPop .rp-x{position:absolute;right:4px;top:4px;min-height:36px;min-width:36px;padding:0;border:0;background:none;color:var(--mut)}
#rmPop .rp-who{display:flex;align-items:center;gap:6px;font-weight:600;padding-right:36px;flex-wrap:wrap}
#rmPop .rp-role{font:600 11px/18px Inter,system-ui,sans-serif;padding:0 8px;border-radius:999px;color:#fff;background:var(--rmc)}
#rmPop .rp-anc{font-size:12.5px;color:var(--mut);margin-top:2px;overflow-wrap:anywhere}
#rmPop .rp-who{font-size:12px;color:var(--mut);margin:2px 0 0}
#rmPop .rp-body{margin:6px 0 0;overflow-wrap:anywhere;white-space:pre-wrap}
#rmPop .rp-reps{list-style:none;margin:6px 0 0;padding:0}
#rmPop .rp-reps li{border-top:1px solid var(--line);padding:6px 0 0;margin-top:6px;font-size:13.5px;overflow-wrap:anywhere}
#rmPop form{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}
#rmPop form:has(.rcrole) input{flex:1 1 100%}
#rmPop form .rcrole{flex:1}
#rmPop form input{flex:1;min-width:0;min-height:40px}
#rmPop .rp-acts{display:flex;gap:6px;flex-wrap:wrap;margin-top:8px}
#rmPop .rp-acts button{display:inline-flex;align-items:center;gap:5px;min-height:40px}
#rmPop .rp-acts svg{width:15px;height:15px}
#rmPop .rp-done{color:var(--mut);font-size:12.5px;margin-top:6px}
@media print{#rmSel,#rmPop{display:none!important}}
`;
function css() { if (!document.getElementById('rmPopCss')) { const s = document.createElement('style'); s.id = 'rmPopCss'; s.textContent = CSS; document.head.append(s) } }

let host: RemarkHost | null = null;
const sel = document.createElement('div');
const pop = document.createElement('div');
/** What the popover shows: a remark (id) on a surface, or the draft. */
let shown: { id: number | 'draft'; root: HTMLElement; song: number; read: boolean; at?: DOMRect } | null = null;
/** The part the draft is for (G25 B8): '' Hele band; it starts on the part lane the words are in (Drums: …). */
let draftRole = '';
/** The part whose lane (a `Sax:` label and its lines) holds source row `row`, or ''. */
function laneRoleAt(src: string, row: number, names: readonly string[]): string {
  try {
    for (const sec of parseSong(src, [...names]).sections) for (const l of sec.lanes ?? []) if (row >= l.row && row < l.end) return names.find(n => roleKey(n) === roleKey(l.part)) ?? l.part;
  } catch { /* an unparsable text has no lanes */ }
  return '';
}
let picked: { song: number; anchor: TextAnchor; row: number; root: HTMLElement; line?: number; line2?: number } | null = null;
/** The editor's box when root is the text view (Bewerken, Tekst). */
const isText = (root: HTMLElement) => !!textHost() && root === textHost()!.wrap;
/** The context of a root: the song page (its sheet or its text), else a registered surface (Podium). */
const ctxOf = (root: HTMLElement): RemarkCtx | null => root === host?.box || isText(root) ? host?.ctx() ?? null : surfaceOf(root);

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.round(t % 60)).padStart(2, '0')}`;
const linesOf = (src: string) => src.replace(/\r\n?/g, '\n').split('\n');

/** Where a remark is, in words: "Refrein · regel 2 · ‘zout’", "Opname · 0:48–1:04". */
export function anchorWords(a: RemarkAnchor | undefined, place: Place | null, src: string, lost = false, quote = true): string {
  if (!a) return uiText('remark.wholeSong');
  if (a.kind === 'take') return typeof a.at === 'number' ? `${uiText('remark.take')} · ${clock(a.at)}${a.end !== undefined && a.end > a.at ? '–' + clock(a.end) : ''}` : uiText('remark.take');
  if (a.kind === 'ref') return `${a.link.startsWith('sp:') ? 'Spotify' : 'YouTube'} · ${clock(a.at)}${a.end !== undefined && a.end > a.at ? '–' + clock(a.end) : ''}`;
  if (lost || !place) return uiText('remark.lost');
  const row = place.spans[0].row, sec = sectionRange(src, row), bits: string[] = [];
  if (sec?.name) bits.push(sec.name);
  if (place.shape === 'section') return bits.join(' · ') || uiText('remark.section');
  if (place.shape === 'bracket' && a.kind === 'bars') bits.push(a.bar === a.bar2 ? uiText('remark.bar', { n: a.bar }) : uiText('remark.bars', { a: a.bar, b: a.bar2 }));
  else {
    if (sec?.first !== undefined) bits.push(uiText('remark.line', { n: Math.max(1, sheetLineCount(src, sec.first, row)) }));
    const sp = place.spans[0], words = Array.from(linesOf(src)[sp.row] ?? '').slice(sp.from, sp.to).join('').trim();
    if (quote && words && place.spans.length === 1 && words.length <= 40) bits.push(`‘${words}’`);
  }
  return bits.join(' · ');
}

function itemOf(song: number, id: number): Remark | undefined { return layerOf(song)?.items.find(r => r.id === id) }

// ---------- the popover ----------
async function repliesOf(r: Remark): Promise<{ author_name: string; body: string; id: number }[]> {
  const g = await api<{ messages: { id: number; parent?: number; author_name: string; body: string; deleted?: boolean }[] }>('GET', `/api/convs/${r.conv}/messages?all=1`, undefined, true);
  return g.ok ? (g.j.messages ?? []).filter(m => m.parent === r.id && !m.deleted) : [];
}
function close() {
  shown = null; pop.hidden = true; pop.innerHTML = '';
  setLitRemark(0);
  document.querySelectorAll('.ak-rmn.lit').forEach(e => e.classList.remove('lit'));
  if (remarkDraft()) setDraft(null);
}
/** The mark's box and its written line on the surface, in client px. */
function markBox(root: HTMLElement, id: number | 'draft'): { mark: DOMRect; note: DOMRect | null } | null {
  const els = [...root.querySelectorAll<SVGElement | HTMLElement>(`.ak-rmk [data-remark="${id}"]`)];
  if (!els.length) return null;
  let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity, note: DOMRect | null = null;
  for (const e of els) {
    const x = e.getBoundingClientRect();
    if (e.matches('.ak-rmn')) note = x;
    l = Math.min(l, x.left); t = Math.min(t, x.top); r = Math.max(r, x.right); b = Math.max(b, x.bottom);
  }
  return { mark: new DOMRect(l, t, r - l, b - t), note };
}
const phone = () => isPhone();
/** Place the popover: beside every written line in view at a desk, under (or over) the line on a phone. */
// The dock that shows or grows after the popover opened (a take's remark loads its take): the popover moves
// above it. Watched from the first placing on (the player makes the dock after this module starts).
let dockWatched = false;
function watchDock() {
  const mini = document.getElementById('recMini');
  if (dockWatched || !mini) return;
  dockWatched = true;
  new MutationObserver(() => { if (shown) place() }).observe(mini, { attributes: true, attributeFilter: ['hidden'] });
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (shown) place() }).observe(mini);
}
function place(scroll = false) {
  watchDock();
  if (!shown) return;
  const m = markBox(shown.root, shown.id), at = m?.mark ?? shown.at;
  if (!at) { close(); return }
  // The dock (the mini player) is the foot of the view while it shows: the popover stays above it.
  const mini = document.getElementById('recMini'), mr = mini && !mini.hidden ? mini.getBoundingClientRect() : null;
  const vh = Math.min(visualViewport?.height ?? innerHeight, mr && mr.height ? mr.top : Infinity), pane = (shown.root.id === 'stage' || isText(shown.root) ? shown.root : host?.box ?? shown.root).getBoundingClientRect();
  if (phone()) {
    const w = Math.min(innerWidth - 16, Math.max(260, pane.width - 16));
    pop.style.width = `${w}px`;
    pop.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, pane.left + (pane.width - w) / 2))}px`;
    const h = pop.offsetHeight, top = Math.max(at.top, m?.note?.top ?? at.top), bottom = Math.max(at.bottom, m?.note?.bottom ?? at.bottom);
    let y = bottom + 8;
    if (y + h > vh - 8 && top - h - 8 >= Math.max(8, pane.top)) y = top - h - 8;
    else if (y + h > vh - 8 && scroll && (shown.root === host?.box || isText(shown.root))) {
      // Only as far as needed to show the line and the popover together.
      const need = Math.min(y + h - (vh - 8), Math.max(0, top - pane.top - 8));
      const scroller = isText(shown.root) ? textHost()!.ta : host!.box;
      if (need > 0) { scroller.scrollTop += need; requestAnimationFrame(() => place()); }
      y -= need;
    }
    pop.style.top = `${Math.max(8, Math.min(y, vh - h - 8))}px`;
  } else {
    // Beside every written line in view when there is room; else left of the mark, under or over
    // its line: the place that covers the fewest marks and written lines (none, where it can).
    pop.style.width = '320px';
    const W = 320, h = pop.offsetHeight, top = Math.min(at.top, m?.note?.top ?? at.top), bottom = Math.max(at.bottom, m?.note?.bottom ?? at.bottom);
    const MARKS = '.ak-rmn,.ak-rmk path,.ak-kt';
    const own = [...shown.root.querySelectorAll<Element>(MARKS)].map(e => e.getBoundingClientRect()).filter(r => r.width || r.height);
    // From the text the render pane is beside it (W28): its marks, the same remarks, stay in view too.
    const beside = isText(shown.root) && host?.box ? [...host.box.querySelectorAll<Element>(MARKS)].map(e => e.getBoundingClientRect()).filter(r => (r.width || r.height) && r.bottom > 0 && r.top < vh) : [];
    const avoid = [...own, ...beside];
    const far = Math.max(m?.note?.right ?? at.right, ...own.filter(r => r.bottom > top - h && r.top < bottom + h).map(r => r.right));
    const clampX = (x: number) => Math.max(8, Math.min(innerWidth - W - 8, x)), clampY = (y: number) => Math.max(8, Math.min(vh - h - 8, y));
    // Beside the written lines, a little lower when that clears the marks there (at most a few lines down).
    const lower = avoid.filter(r => r.right > far + 16 && r.left < far + 16 + W && r.bottom > top - 10 && r.bottom + 8 - top < 200)
      .map(r => ({ x: far + 16, y: clampY(r.bottom + 8), fit: far + 16 + W <= innerWidth - 8 && r.bottom + 8 + h <= vh - 8 }));
    const cands = [
      { x: far + 16, y: clampY(top - 10), fit: far + 16 + W <= innerWidth - 8 },
      ...lower,
      { x: at.left - W - 16, y: clampY(top - 10), fit: at.left - W - 16 >= 8 },
      { x: clampX(at.left), y: bottom + 8, fit: bottom + 8 + h <= vh - 8 },
      { x: clampX(at.left), y: top - h - 8, fit: top - h - 8 >= 8 },
    ].filter(c => c.fit);
    const cover = (c: { x: number; y: number }) => avoid.reduce((n, r) => n + Math.max(0, Math.min(c.x + W, r.right) - Math.max(c.x, r.left)) * Math.max(0, Math.min(c.y + h, r.bottom) - Math.max(c.y, r.top)), 0);
    const best = cands.map(c => ({ c, n: cover(c) })).sort((a, b) => a.n - b.n)[0]?.c ?? { x: clampX(at.right + 16), y: clampY(top - 10) };
    pop.style.left = `${best.x}px`; pop.style.top = `${best.y}px`;
  }
}
function who(name: string, role?: string): string {
  const ink = remarkInk(role);
  return `<div class="rp-who" style="--rmc:${ink.stored}"><span class="av" aria-hidden="true" style="--s:22px;--av:${ink.stored};font-size:10px">${esc((Array.from(name.trim())[0] ?? '?').toUpperCase())}</span>${esc(name)}${role ? ` <span class="rp-role">${esc(role)}</span>` : ''}</div>`;
}
async function open(root: HTMLElement, song: number, id: number | 'draft', opts: { read?: boolean; at?: DOMRect; scroll?: boolean } = {}) {
  css();
  const c = ctxOf(root);
  shown = { id, root, song, read: !!opts.read, at: opts.at };
  setLitRemark(typeof id === 'number' ? id : 0);
  document.querySelectorAll('.ak-rmn.lit').forEach(e => e.classList.remove('lit'));
  root.querySelector(`.ak-rmn[data-remark="${id}"]`)?.classList.add('lit');
  const src = c?.text ?? '';
  const x = `<button type="button" class="rp-x" data-rp="x" aria-label="${uiAttribute('common.close')}">${icon('x')}</button>`;
  if (id === 'draft') {
    const d = remarkDraft();
    if (!d) return;
    const names = rolesOf(song)?.names ?? [];
    draftRole = d.anchor.kind === 'text' || d.anchor.kind === 'bars' ? laneRoleAt(src, d.anchor.row, names) : '';
    pop.innerHTML = `${x}${who(app.me?.name ?? '')}<div class="rp-anc">${esc(anchorWords(d.anchor, d.place, src))}</div>
      <p class="small rp-who" id="rpWho">${uiText('whoSees.band')}</p>
      <form data-rp-form="new"><input name="t" maxlength="4000" autocomplete="off" placeholder="${uiAttribute('remark.placeholder')}" aria-label="${uiAttribute('remark.label')}" aria-describedby="rpWho">${roleChipHtml(names, draftRole, 'data-rp-role')}<button class="pri" type="submit">${uiText('remark.post')}</button></form>`;
    pop.setAttribute('aria-label', uiText('remark.label'));
    pop.hidden = false; place(opts.scroll ?? true);
    pop.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    return;
  }
  const r = itemOf(song, id);
  if (!r) { close(); return }
  const l = layerOf(song)!, pl = c ? placeOn(r, c, l) : r.place ?? null;
  const done = r.state === 'done';
  const acts: string[] = [];
  if (!opts.read && !done) {
    if ((r.anchor?.kind === 'take' && r.rec && typeof r.anchor.at === 'number') || r.anchor?.kind === 'ref')
      acts.push(`<button type="button" data-rp="play">${icon('repeat')}${uiText(r.anchor.end !== undefined && r.anchor.end > r.anchor.at ? 'remark.playLoop' : 'remark.playHere')}</button>`);
    acts.push(`<button type="button" data-rp="done">${icon('check')}${uiText('remark.done')}</button>`);
    if (pl && (pl.shape !== 'dotted') && c && !c.stage && host && (root === host.box || isText(root)) && !host.kantLock()) acts.push(`<button type="button" data-rp="sheet">${icon('pencil')}${uiText('remark.toSheet')}</button>`);
  }
  pop.innerHTML = `${x}${who(r.author_name, r.role)}<div class="rp-anc">${esc(anchorWords(r.anchor, pl, src, r.lost))}</div><p class="rp-body"></p>
    ${opts.read ? '' : '<ul class="rp-reps"></ul>'}
    ${done ? `<p class="rp-done">${r.promoted ? uiText('remark.doneOnSheet') : uiText('remark.doneState')}</p>` : ''}
    ${opts.read || done ? '' : `<form data-rp-form="reply"><input name="t" maxlength="4000" autocomplete="off" placeholder="${uiAttribute('remark.replyPlaceholder')}" aria-label="${uiAttribute('remark.reply')}"><button type="submit">${uiText('remark.post')}</button></form>`}
    ${acts.length ? `<div class="rp-acts">${acts.join('')}</div>` : ''}`;
  pop.querySelector('.rp-body')!.textContent = r.body;
  pop.setAttribute('aria-label', uiText('remark.label'));
  pop.hidden = false; place(opts.scroll);
  if (!opts.read && (r.replies ?? 0) > 0) {
    const reps = await repliesOf(r);
    if (shown?.id !== id) return;
    const ul = pop.querySelector('.rp-reps');
    if (ul) ul.innerHTML = reps.map(m => `<li><b>${esc(m.author_name)}</b> ${esc(m.body)}</li>`).join('');
    place();
  }
}
/** Open the remark on the song page (the head list, a notice later): its mark when drawn, else beside the trigger. */
export function openRemark(song: number, id: number, trigger?: HTMLElement) {
  if (!host) return;
  // In Bewerken (Tekst) the remark opens at its mark in the text, scrolled into view.
  const tn = textNote(id), th = textHost();
  if (tn && th) {
    const r = tn.getBoundingClientRect(), b = th.wrap.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) { th.ta.scrollTop += r.top - b.top - b.height / 3; th.ta.dispatchEvent(new Event('scroll')) }
    void open(th.wrap, song, id);
    return;
  }
  const note = host.box.querySelector<HTMLElement>(`.ak-rmn[data-remark="${id}"]`);
  if (note) {
    const r = note.getBoundingClientRect(), b = host.box.getBoundingClientRect();
    if (r.top < b.top || r.bottom > b.bottom) note.scrollIntoView({ block: 'center' });
    void open(host.box, song, id);
    return;
  }
  void open(host.box, song, id, { at: trigger?.getBoundingClientRect() ?? host.box.getBoundingClientRect() });
}

/** A notice or an Overleg chip lands here (/liedjes/{song}?opmerking={id}, G25 B10, J6): the
 *  sheet at the remark with its popover open; a take's remark also loads that take in the dock
 *  at its moment, paused, its stretch on repeat, so one tap on play loops it. */
export async function landRemark(song: number, id: number): Promise<boolean> {
  await loadRemarks(song);
  const r = itemOf(song, id);
  if (!r || r.deleted) { toast(uiText('remark.gone'), 6000); return false }
  if (r.anchor?.kind === 'take' && r.rec && typeof r.anchor.at === 'number') await loopTake(r.rec, r.anchor.at, r.anchor.end, false);
  // The marks are drawn once the sheet has rendered (the layer may already be here, read by Overleg's chips).
  for (let i = 0; i < 80 && !host?.box.querySelector(`.ak-rmn[data-remark="${id}"]`) && r.state === 'open' && forMe(r); i++) await new Promise(f => setTimeout(f, 50));
  openRemark(song, id);
  return true;
}

async function post(form: HTMLFormElement) {
  if (!shown) return;
  const input = form.querySelector<HTMLInputElement>('input')!, text = input.value.trim();
  if (!text) { input.focus(); return }
  const song = shown.song, btn = form.querySelector<HTMLButtonElement>('button')!;
  btn.disabled = true;
  if (form.dataset.rpForm === 'new') {
    const d = remarkDraft();
    if (!d) return;
    const role = draftRole.trim();
    const res = await api<Remark>('POST', `/api/songs/${song}/comments`, { text, anchor: d.anchor, ...(role ? { role } : {}) });
    btn.disabled = false;
    if (!res.ok) { toast(res.status === 0 ? uiText('remark.offline') : uiText('remark.failed'), 6000, 'shake'); return }
    const r: Remark = { ...res.j, anchor: d.anchor, state: 'open', place: d.place, replies: 0, ...(role ? { role } : {}) };
    draftRole = '';
    const l = layerOf(song);
    if (l && l.rev !== d.anchor.rev) void loadRemarks(song, true);
    shown = null; pop.hidden = true; setDraft(null);
    settleRemark(song, r);
    return;
  }
  const r = itemOf(song, shown.id as number);
  if (!r) return;
  const res = await api<{ id: number }>('POST', `/api/songs/${song}/comments`, { text, parent: r.id });
  btn.disabled = false;
  if (!res.ok) { toast(res.status === 0 ? uiText('remark.offline') : uiText('remark.failed'), 6000, 'shake'); return }
  r.replies = (r.replies ?? 0) + 1;
  input.value = '';
  pop.querySelector('.rp-reps')?.insertAdjacentHTML('beforeend', `<li><b>${esc(app.me?.name ?? '')}</b> ${esc(text)}</li>`);
  settleRemark(song, r);
  place();
}
async function setDone(song: number, r: Remark, done: boolean) {
  const res = await api<Remark>('POST', `/api/comments/${r.id}/done`, { done });
  if (!res.ok) { toast(uiText('remark.failed'), 5000, 'shake'); return false }
  if (done) { r.state = 'done'; r.done_at = Date.now(); settleRemark(song, r) }
  else await loadRemarks(song, true);
  return true;
}
async function toSheet(song: number, r: Remark) {
  if (!host) return;
  const c = host.ctx(), why = host.kantLock();
  if (why || !c) { toast(why || uiText('remark.failed'), 6000); return }
  const l = layerOf(song), pl = l ? placeOn(r, c, l) : null, rows = pl ? kantRows(c.text, pl) : null;
  const next = rows ? addKant(c.text, rows.from, rows.to, r.body.replace(/\s+/g, ' ').trim().slice(0, 200)) : null;
  if (!next) { toast(uiText('remark.failed'), 5000, 'shake'); return }
  close();
  const rev = await host.promote(next.text);
  if (!rev) return;
  const res = await api<{ promoted?: number }>('POST', `/api/messages/${r.id}/promoted`, { rev });
  if (!res.ok) { toast(uiText('remark.failed'), 5000, 'shake'); return }
  r.promoted = rev; r.state = 'done'; r.done_at = Date.now();
  settleRemark(song, r);
  toast(uiText('remark.onSheet'), 4000, 'nod');
}

pop.addEventListener('submit', e => { e.preventDefault(); void post(e.target as HTMLFormElement) });
// The parts arrived after the draft opened: its chip joins the form.
onRoles(() => {
  const f = shown?.id === 'draft' ? pop.querySelector<HTMLFormElement>('form[data-rp-form=new]') : null;
  const names = shown ? rolesOf(shown.song)?.names ?? [] : [];
  if (f && names.length && !f.querySelector('[data-rp-role]')) f.querySelector('button[type=submit]')?.insertAdjacentHTML('beforebegin', roleChipHtml(names, draftRole, 'data-rp-role'));
});
pop.addEventListener('change', e => { const t = e.target as HTMLElement; if (t instanceof HTMLSelectElement && t.hasAttribute('data-rp-role')) draftRole = t.value });
pop.addEventListener('click', e => {
  const a = (e.target as HTMLElement).closest<HTMLElement>('[data-rp]')?.dataset.rp;
  if (!a || !shown) return;
  if (a === 'x') { close(); return }
  const song = shown.song, r = typeof shown.id === 'number' ? itemOf(song, shown.id) : undefined;
  if (!r) return;
  if (a === 'play' && r.anchor?.kind === 'take' && r.rec && typeof r.anchor.at === 'number') void loopTake(r.rec, r.anchor.at, r.anchor.end);
  // A remark on the original (G25 B7): the dock plays that YouTube or Spotify link and repeats the stretch.
  if (a === 'play' && r.anchor?.kind === 'ref') playRef(r.anchor.link, r.anchor.at, r.anchor.end);
  if (a === 'done') {
    close();
    void setDone(song, r, true).then(ok => ok && undoToast(uiText('remark.doneToast'), () => setDone(song, r, false)));
  }
  if (a === 'sheet') void toSheet(song, r);
});
pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); close() } });

// ---------- the selection bar ----------
function hideSel() { sel.hidden = true; picked = null }
/** The selection on the song page's sheet (or in its text) as a text anchor on its saved revision, or null. */
function selectionAnchor(): { song: number; anchor: TextAnchor; rect: DOMRect; root: HTMLElement; line?: number; line2?: number } | null {
  if (!host || host.busy()) return null;
  return sheetSelection() ?? textAnchor();
}
/** A selection in the textarea of Bewerken (Tekst), shown and focused. */
function textAnchor(): { song: number; anchor: TextAnchor; rect: DOMRect; root: HTMLElement } | null {
  const ts = textSelection(), c = ts && host?.ctx();
  if (!ts || !c) return null;
  const lines = linesOf(c.text), w = wholeWords(lines, ts.row, ts.col, ts.row2, ts.col2);
  if (w.row2 < w.row || (w.row2 === w.row && w.col2 <= w.col)) return null;
  const anchor: TextAnchor = { kind: 'text', rev: c.rev, row: w.row, col: w.col, row2: w.row2, col2: w.col2 };
  return placeOf(anchor, c.text) ? { song: c.song, anchor, rect: ts.rect, root: textHost()!.wrap } : null;
}
/** A selection on the rendered sheet. */
function sheetSelection(): { song: number; anchor: TextAnchor; rect: DOMRect; root: HTMLElement; line?: number; line2?: number } | null {
  if (!host) return null;
  const s = getSelection();
  if (!s || s.isCollapsed || !s.rangeCount) return null;
  const rg = s.getRangeAt(0);
  if (!host.box.contains(rg.commonAncestorContainer) || !(rg.commonAncestorContainer.nodeType === 3 ? rg.commonAncestorContainer.parentElement : rg.commonAncestorContainer as HTMLElement)?.closest('.ak-page')) return null;
  const c = host.ctx();
  if (!c) return null;
  const lines = linesOf(c.text);
  const a = colAt(lines, rg.startContainer, rg.startOffset, false), b = colAt(lines, rg.endContainer, rg.endOffset, true);
  if (!a || !b || b.row < a.row || (b.row === a.row && b.col <= a.col)) return null;
  const w = wholeWords(lines, a.row, a.col, b.row, b.col);
  const anchor: TextAnchor = { kind: 'text', rev: c.rev, row: w.row, col: w.col, row2: w.row2, col2: w.col2 };
  if (!placeOf(anchor, c.text)) return null;
  return { song: c.song, anchor, rect: rg.getBoundingClientRect(), root: host.box, line: sheetLineRow(rg.startContainer), line2: sheetLineRow(rg.endContainer) };
}
/** The start row of the sheet line a node is in (a lyric under its chord line: the chord line), as the margin bar picks lines. */
function sheetLineRow(n: Node): number | undefined {
  const d = (n.nodeType === 3 ? n.parentElement : n as Element)?.closest<HTMLElement>('.ak-b > div');
  if (!d) return undefined;
  const own = d.dataset.r ?? d.dataset.ln ?? (d.classList.contains('ak-ly') ? (d.previousElementSibling as HTMLElement | null)?.dataset.ln : undefined);
  return own !== undefined ? +own : undefined;
}
let selT = 0;
function onSelection() {
  clearTimeout(selT);
  selT = window.setTimeout(() => {
    const x = selectionAnchor();
    if (!x) { hideSel(); return }
    css();
    picked = { song: x.song, anchor: x.anchor, row: x.anchor.row, root: x.root, line: x.line, line2: x.line2 };
    rolesOf(x.song); // the draft's part chip is ready by the time Opmerking is tapped
    sel.innerHTML = `<button type="button" data-rs="remark">${icon('chat')}${uiText('remark.makeShort')}</button><button type="button" data-rs="kant">${icon('pencil')}${uiText('uiLiedjes.kanttekening')}</button>` +
      (host?.ownable?.() ? `<button type="button" data-rs="own">${icon('lock')}${uiText('remark.myNote')}</button>` : '');
    sel.hidden = false;
    const w = sel.offsetWidth, h = sel.offsetHeight, coarse = matchMedia('(pointer:coarse)').matches;
    // On a touch screen the phone's own copy menu sits above a selection: the bar goes below it.
    let y = coarse ? x.rect.bottom + 10 : x.rect.top - h - 8;
    if (y < 8) y = x.rect.bottom + 10;
    if (y + h > (visualViewport?.height ?? innerHeight) - 8) y = Math.max(8, x.rect.top - h - 8);
    sel.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, x.rect.left + x.rect.width / 2 - w / 2))}px`;
    sel.style.top = `${y}px`;
  }, 150);
}
sel.addEventListener('pointerdown', e => e.preventDefault()); // keep the selection while the bar is used
sel.addEventListener('click', e => {
  const a = (e.target as HTMLElement).closest<HTMLElement>('[data-rs]')?.dataset.rs;
  if (!a || !picked || !host) return;
  const p = picked, c = host.ctx();
  hideSel();
  if (isText(p.root)) { const ta = textHost()!.ta; ta.setSelectionRange(ta.selectionEnd, ta.selectionEnd) } else getSelection()?.removeAllRanges();
  // Kanttekening is the band's text; Mijn notitie my own margin (W30), both over the selected lines.
  if (a === 'kant' || a === 'own') { host.kant(p.line ?? p.row, { to: p.line2 ?? p.line ?? p.row, aud: a === 'own' ? 'me' : 'band' }); return }
  if (!c || c.song !== p.song) return;
  if (!c.saved) { toast(uiText('remark.saveFirst'), 6000, 'shake'); return }
  const place = placeOf(p.anchor, c.text);
  if (!place) return;
  setDraft({ song: p.song, anchor: p.anchor, place });
  void open(p.root, p.song, 'draft');
});

// ---------- the head list ----------
/** Open remarks for me on the song (on the sheet or without a place): the chip's count. */
export function openCount(song: number): number {
  return (layerOf(song)?.items ?? []).filter(r => (r.state === 'open' || r.state === 'noplace') && !r.deleted && forMe(r)).length;
}
export function remarkList(trigger: HTMLElement, song: number) {
  if (!host) return;
  const l = layerOf(song), c = host.ctx();
  if (!l) return;
  const mine = l.items.filter(r => !r.deleted && r.state !== 'talk' && forMe(r));
  const row = (r: Remark, hint: string, run: () => void): CtxItem => ({ label: `${r.author_name} · ${lineText(r)}`, hint, run, badge: r.replies || undefined });
  const items: CtxItem[] = [];
  const onSheet = mine.filter(r => r.state === 'open' && c && placeOn(r, c, l));
  const noPlace = mine.filter(r => r.state === 'noplace' || (r.state === 'open' && !(c && placeOn(r, c, l))));
  const done = mine.filter(r => r.state === 'done');
  if (onSheet.length) items.push({ label: uiText('remark.listOpen') }, ...onSheet.map(r => row(r, anchorWords(r.anchor, c ? placeOn(r, c, l) : null, c?.text ?? ''), () => openRemark(song, r.id, trigger))));
  if (noPlace.length) items.push(...(items.length ? ['-' as CtxItem] : []), { label: uiText('remark.listNoPlace') }, ...noPlace.map(r => row(r, anchorWords(r.anchor, null, c?.text ?? '', !!r.lost || r.anchor?.kind === 'text' || r.anchor?.kind === 'bars' || r.anchor?.kind === 'section'),
    () => { if (r.anchor?.kind === 'take' && r.rec && typeof r.anchor.at === 'number') void loopTake(r.rec, r.anchor.at, r.anchor.end); if (r.anchor?.kind === 'ref') playRef(r.anchor.link, r.anchor.at, r.anchor.end); openRemark(song, r.id, trigger) })));
  if (done.length) items.push(...(items.length ? ['-' as CtxItem] : []), { label: uiText('remark.listDone') }, ...done.map(r => row(r, r.promoted ? uiText('remark.doneOnSheet') : uiText('remark.doneState'), () => openRemark(song, r.id, trigger))));
  if (!items.length) items.push({ label: uiText('remark.none') });
  menu(trigger, items, uiText('remark.listTitle'), 'start');
}

export function bindRemarks(h: RemarkHost) {
  host = h;
  sel.id = 'rmSel'; sel.hidden = true; sel.setAttribute('role', 'toolbar'); sel.setAttribute('aria-label', uiText('remark.selBar'));
  pop.id = 'rmPop'; pop.hidden = true; pop.setAttribute('role', 'dialog');
  document.body.append(sel, pop);
  document.addEventListener('selectionchange', onSelection);
  // A tap on a written line opens its remark; Podium shows it read only. The tap is the
  // line's own: it neither turns a page nor reaches the sheet's line and chord taps.
  const stop = (e: Event) => { if ((e.target as Element | null)?.closest?.('.ak-rmn')) e.stopPropagation() };
  for (const t of ['pointerdown', 'pointerup', 'mousedown', 'touchstart', 'touchend']) document.addEventListener(t, stop, true);
  document.addEventListener('click', e => {
    const b = (e.target as Element | null)?.closest?.<HTMLElement>('.ak-rmn');
    if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const root = b.closest<HTMLElement>('#stage') ?? (b.closest<HTMLElement>('.edwrap') && textHost()?.wrap) ?? host!.box, c = ctxOf(root);
    const id = b.dataset.remark === 'draft' ? 'draft' : +b.dataset.remark!;
    if (!c) return;
    if (shown?.id === id && shown.root === root) { close(); return }
    void open(root, c.song, id, { read: root.id === 'stage' });
  }, true);
  // A tap elsewhere closes the popover (the draft's words are kept only while it is open).
  document.addEventListener('pointerdown', e => {
    const t = e.target as Element;
    if (!shown || pop.contains(t) || t.closest?.('.ak-rmn,#rmSel,.pop,#toast')) return;
    close();
  });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && shown && !pop.contains(e.target as Node)) close() });
  h.box.addEventListener('scroll', () => { if (shown) place() }, { passive: true });
  $('stage').addEventListener('scroll', () => { if (shown) place() }, { passive: true });
  const th = textHost();
  if (th) {
    th.ta.addEventListener('scroll', () => { if (shown) place(); if (!sel.hidden) hideSel() }, { passive: true });
    // A selection in the textarea need not reach the document's selectionchange.
    for (const t of ['select', 'selectionchange', 'keyup', 'mouseup']) th.ta.addEventListener(t, onSelection);
  }
  addEventListener('resize', () => { if (shown) place() });
  onRemarks(() => {
    if (shown && shown.id !== 'draft' && !markBox(shown.root, shown.id) && !shown.at) { close(); return }
    if (!shown) return;
    // A redraw makes the written lines anew: the open one stays lit.
    shown.root.querySelector(`.ak-rmn[data-remark="${shown.id}"]`)?.classList.add('lit');
    place();
  });
}
export const closeRemark = close;
