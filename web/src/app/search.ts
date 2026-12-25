import { t as uiText, uiAttribute } from './i18n.ts';
// Global search (docs/UX.md §4g): Ctrl/⌘ K, or the magnifier in the top bar,
// opens a dialog over the app. One server query (GET /api/search) over songs
// and their versions, setlists, events, rehearsal notes, recordings,
// conversations, collections, chords and members. The server decides what
// this member may see and sends its labels as i18n keys (searchlabel.ts).
// Local groups come at once: palette actions (Nieuw liedje, Opname starten)
// and pages and settings. Keyboard first: type, ↓/↑ through the results,
// Enter opens one in the app, Esc closes.

import { helpDetails } from './help.ts';
import { $, esc, api, app, on, may, owner, musician, homeOnly, full } from './core.ts';
import { t as tr } from './i18n.ts';
import { icon } from './icons.ts';
import { takePills, type TakeCtx } from './takepills.ts';
import { placeHits, preferredHit, land, keywords, type Place } from './places.ts';
import { libraryChord } from './grepen.ts';
import { bandWritable } from './bandgate.ts';
import { labelText, factsText, labelDeps, ACTIONS, type Label } from './searchlabel.ts';
import { proposeSong } from './kiezen.ts';

/** The last option for a lid: propose what you typed as a song (Kiezen, kiezen.ts). */
const PROPOSE = '#voorstellen';

import { eventName, partName } from './firstday.ts';
interface Hit { band?: string; event?: { kind: string; place?: string; day: string; time: string; note?: string }; place?: Place; kind: string; id: number; title: string; sub?: string; hit?: string; facts?: Label[]; hitl?: Label; icon?: string; href: string; t?: number; take?: boolean; kept?: boolean; subtitle?: string; ctx?: TakeCtx }

/** A hit's title when it has none of its own (an untitled song, set or topic-less note). */
const untitled = (kind: string) => tr(kind === 'song' ? 'songs.untitled' : kind === 'setlist' ? 'search.setlistUntitled' : kind === 'note' ? 'search.noteUntitled' : 'songs.untitled');
interface Res { q: string; groups: { kind: string; hits: Hit[] }[] }

const head = (): Record<string, [string, string]> => ({
  action: [tr('search.actions'), 'plus'], note: [tr('search.notes'), 'list'],
  grip: [tr('rail.grepen'), 'chords'], chord: [tr('search.chords'), 'chords'], member: [tr('bandtab.leden'), 'people'],
  propose: [tr('search.proposeHead'), 'bulb'], song: [tr('rail.liedjes'), 'note'], setlist: [tr('rail.setlijsten'), 'list'], event: [tr('search.events'), 'calendar'],
  recording: [tr('rail.opnames'), 'listen'], conv: [tr('rail.overleg'), 'chat'], collectie: [tr('search.collections'), 'chords'], place: [tr('search.places'), 'sliders'],
});

const CSS = `
#srchBtn{background:none;border:0;color:#f4ece4;min-height:0;padding:4px;margin-left:auto;margin-right:2px}
#admBtn{position:relative;background:none;border:0;color:#f4ece4;min-height:0;padding:4px;margin-left:auto;margin-right:2px}#admBtn .ic{width:22px;height:22px}#admBtn[aria-current=page]{color:var(--acc)}#admBtn .nb{position:absolute;top:-2px;right:-4px;border-radius:10px;min-width:17px;line-height:17px;font-size:11px;background:var(--action);color:#fff;text-align:center;padding:0 3px}#admBtn:not([hidden])~#srchBtn,#admBtn:not([hidden])~#noticeBtn,#admBtn:not([hidden])~#who{margin-left:0}
#srchBtn .ic{width:22px;height:22px}#srchBtn:not([hidden])~#noticeBtn{margin-left:0}#srchBtn:not([hidden])~#who{margin-left:0}
#srch{position:fixed;inset:0;z-index:80;background:rgba(0,0,0,.45);display:flex;justify-content:center;align-items:flex-start;padding:10vh 12px 12px}
#srch[hidden]{display:none}
#srch .srbox{width:min(640px,100%);max-height:80vh;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:14px;box-shadow:0 18px 50px rgba(0,0,0,.35);overflow:hidden}
#srch .srin{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid var(--line)}
#srch .srin .ic{width:20px;height:20px;color:var(--mut);flex:none}
#srch .srin input{flex:1;min-width:0;border:0;background:none;font-size:17px;outline:none;padding:0}
#srch .srin kbd{font:inherit;font-size:12px;color:var(--mut);border:1px solid var(--line);border-radius:6px;padding:1px 6px}
.plflash{animation:plflash 2s ease-out}@keyframes plflash{0%,40%{box-shadow:0 0 0 3px var(--acc);border-radius:10px}100%{box-shadow:0 0 0 3px transparent}}
#srch .srlist{overflow:auto;padding:6px}
#srch h3{margin:10px 8px 4px;font-size:12px;text-transform:uppercase;letter-spacing:.04em;color:var(--mut)}
#srch .sropt{display:flex;gap:10px;align-items:flex-start;width:100%;text-align:left;border:0;background:none;border-radius:9px;padding:7px 8px;min-height:0;white-space:normal;font-weight:400;color:inherit;text-decoration:none}
#srch .sropt .ic{width:18px;height:18px;flex:none;margin-top:2px;color:var(--mut)}
#srch .sropt b{display:block;font-weight:600;overflow-wrap:anywhere}
#srch .sropt .srband{display:block;font-size:13px;font-weight:600;color:var(--accent-text);overflow-wrap:anywhere}
#srch .srclose{display:none}
#srch .sropt .small{display:block;color:var(--mut);overflow-wrap:anywhere}
#srch .sropt .tpill .ic{width:12px;height:12px;margin-top:0}#srch .sropt>span{min-width:0}
#srch .sropt[aria-selected=true]{background:var(--card);outline:2px solid var(--sup);outline-offset:-2px}
#srch .srnote{padding:14px 12px;color:var(--mut)}
@media (max-width:700px){#srch{padding:8px}#srch .srbox{max-height:calc(100vh - 16px);max-height:calc(100dvh - 16px)}
#srch .sropt{min-height:44px;align-items:center}#srch .srin{padding-block:4px}#srch .srin kbd{display:none}
#srch .srclose{display:inline-flex;min-width:44px;min-height:44px;padding:8px;align-items:center;justify-content:center}}
@media (pointer:coarse){#srch .sropt{min-height:44px}#srch .srclose{min-width:44px;min-height:44px}} /* COH-12: the same targets for a finger at any width */`;

let el: HTMLElement, inp: HTMLInputElement, list: HTMLElement;
let timer = 0, seq = 0, hits: Hit[] = [], sel = 0, back: HTMLElement | null = null;
let searchOwner = '';
let pending = false, openWhenReady = false, navigated = false;

// Invalidate the previous query as soon as the text changes. A fast Enter
// can arrive during the debounce or while the previous request is in flight.
function cancelQuery() {
  clearTimeout(timer);
  seq++;
  pending = openWhenReady = navigated = false;
}

function gripGroups(q: string): Res['groups'] {
  if (!libraryChord(q)) return [];
  return [{ kind: 'grip', hits: [{ kind: 'grip', id: 0, title: q, href: '/grepen?akkoord=' + encodeURIComponent(q) }] }];
}

function search(delay = 0) {
  cancelQuery();
  const q = inp.value.trim();
  if (q.length < 2) {
    const groups = gripGroups(q);
    draw(groups.length ? { q, groups } : null);
    return;
  }
  hits = [];
  inp.removeAttribute('aria-activedescendant');
  list.innerHTML = `<p class="srnote small">${tr('common.loading')}</p>`;
  pending = true;
  if (delay) timer = window.setTimeout(run, delay);
  else void run();
}

/** Open the search dialog (optionally with text). */
export function openSearch(text = '') {
  if (!app.me || app.me.tier === 'geen') return;
  if (owner() !== searchOwner) inp.value = '';
  searchOwner = owner();
  back = document.activeElement as HTMLElement | null;
  el.hidden = false;
  if (text) inp.value = text;
  inp.focus(); inp.select();
  search();
}

export function closeSearch() {
  cancelQuery();
  el.hidden = true;
  hits = []; list.replaceChildren(); inp.removeAttribute('aria-activedescendant');
  back?.focus?.();
}

function go(path: string, place?: Place) {
  if (path === PROPOSE) { const q = inp.value.trim(); closeSearch(); void proposeSong({ title: q }); return }
  closeSearch();
  // A result from another band needs a fresh app shell, just like
  // switching via the band menu. Keep the fragment and selected time.
  if (path.startsWith('/b/')) { location.assign(path); return }
  const [route, hash] = path.split('#');
  history.pushState(null, '', route + (hash ? '#' + hash : ''));
  dispatchEvent(new PopStateEvent('popstate'));
  if (place) land(place);
}

async function run() {
  const q = inp.value.trim(), me = seq;
  const places = placeHits(q).filter(p => {
    if (p.href === '/band/spullen' || p.href === '/band/bandpagina#uitgaven') return app.me && may('beheer');
    if (p.href === '/ik/opnames#releases') return app.me && (musician() || homeOnly());
    return true;
  }).map(p => ({ kind: 'place', id: 0, title: p.title, sub: p.where, href: p.href, place: p }) as Hit);
  const local = gripGroups(q);
  const acts = actionHits(q);
  if (acts.length) local.push({ kind: 'action', hits: acts });
  if (places.length) local.push({ kind: 'place', hits: places });
  if (local.length) draw({ q, groups: local }); // at once, before the server answers
  const r = await api<Res>('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, true);
  if (me !== seq || el.hidden || owner() !== searchOwner) return; // a newer query or closed meanwhile
  const groups = [...local, ...(r.ok ? r.j.groups : [])];
  const picked = navigated ? hits[sel] : undefined;
  pending = false;
  draw({ q, groups }, !r.ok && !local.length);
  // A local setting can match a word in the exact title of a topic.
  // Wait for the complete list unless the user already picked a result.
  // A fast Enter must never propose a new song or resolve a tie.
  const preferred = preferredHit(q, hits.filter(h => h.href !== PROPOSE));
  if (picked && hits.includes(picked)) move(hits.indexOf(picked) - sel);
  else if (preferred) {
    if (openWhenReady) go(preferred.href, preferred.place);
    else if (preferred !== hits[sel]) move(hits.indexOf(preferred) - sel);
  }
}

/** Palette actions whose words match q, for whom the control they open is there (searchlabel.ts ACTIONS). */
function actionHits(q: string): Hit[] {
  const who = { full: full(), writable: bandWritable() };
  const acts = ACTIONS.filter(a => a.may(who));
  const list = acts.map(a => ({ title: tr(a.title), where: tr(a.sub), href: a.href, words: [a.title, a.words].map(k => keywords(k as Parameters<typeof keywords>[0])).join(' ') }));
  return placeHits(q, list, 2).map(p => ({ kind: 'action', id: 0, title: p.title, sub: p.where, href: p.href, icon: acts.find(a => a.href === p.href)?.icon }));
}

function draw(res: Res | null, failed = false) {
  hits = []; sel = 0;
  inp.removeAttribute('aria-activedescendant');
  if (!res) { list.innerHTML = `<p class="srnote small">${tr('search.intro')}</p>${helpDetails('zoeken')}`; return }
  if (failed) { list.innerHTML = `<p class="srnote small">${tr('search.failed')}</p>`; return }
  // A song you looked for and the band does not have yet: propose it from here (one route, kiezen.ts).
  const known = res.groups.some(g => g.kind === 'song' && g.hits.some(h => !h.href.startsWith('/b/') && h.title.trim().toLowerCase() === res.q.toLowerCase()));
  if (res.q.length >= 2 && may('beheer') && !known) res = { ...res, groups: [...res.groups, { kind: 'propose', hits: [{ kind: 'propose', id: 0, title: tr('search.propose', { q: res.q }), sub: tr('search.proposeSub'), href: PROPOSE }] }] };
  if (!res.groups.length) { list.innerHTML = `<p class="srnote small">${tr('search.none', { q: esc(res.q) })}</p>`; return }
  const heads = head();
  list.innerHTML = res.groups.map(g => {
    const [title, ic] = heads[g.kind] ?? [g.kind, 'search'];
    return `<h3 id="srh-${g.kind}">${title}</h3><div role="group" aria-labelledby="srh-${g.kind}">${g.hits.map(h => {
      const i = hits.push(h) - 1;
      const e = h.event;
      if (h.facts) h = { ...h, sub: factsText(h.facts, labelDeps) };
      if (h.hitl) h = { ...h, hit: labelText(h.hitl, labelDeps) };
      if (!h.title && g.kind !== 'place' && g.kind !== 'action') h = { ...h, title: untitled(g.kind) };
      if (e) h = { ...h, title: [eventName(e.kind), e.place].filter(Boolean).join(' · '),
        sub: [labelDeps.day(e.day), partName(e.time)].filter(Boolean).join(' · '), hit: e.note ? tr('firstday.note').toLowerCase() + ': ' + e.note : '' };
      return `<a class="sropt" role="option" id="sro${i}" data-i="${i}" href="${esc(h.href)}" aria-selected="${i === 0}">${icon(h.icon ?? ic)}<span>${h.band ? `<span class="srband">${esc(h.band)}</span>` : ''}<b>${esc(h.title)}</b>${h.subtitle ? ` <span class="tsub">${esc(h.subtitle)}</span>` : ''}
        ${h.sub || (h.kept && !h.ctx) ? `<span class="small">${esc([h.sub, h.kept && !h.ctx ? tr('search.kept') : ''].filter(Boolean).join(' · '))}</span>` : ''}${h.hit ? `<span class="small">${esc(h.hit)}</span>` : ''}${h.ctx ? takePills(h.ctx) : ''}</span></a>`;
    }).join('')}</div>`;
  }).join('');
  inp.setAttribute('aria-activedescendant', 'sro0');
}

function move(d: number) {
  if (!hits.length) return;
  navigated = true;
  list.querySelector(`#sro${sel}`)?.setAttribute('aria-selected', 'false');
  sel = (sel + d + hits.length) % hits.length;
  const o = list.querySelector<HTMLElement>(`#sro${sel}`);
  o?.setAttribute('aria-selected', 'true');
  o?.scrollIntoView({ block: 'nearest' });
  inp.setAttribute('aria-activedescendant', `sro${sel}`);
}

export function initSearch() {
  document.head.append(Object.assign(document.createElement('style'), { id: 'searchCss', textContent: CSS }));
  const btn = Object.assign(document.createElement('button'), { id: 'srchBtn', hidden: true, type: 'button' });
  btn.setAttribute('aria-label', uiText('search.label'));
  btn.dataset.tip = uiText('search.tip');
  btn.dataset.i18nLabel = 'search.label'; btn.dataset.i18nTip = 'search.tip'; // localize() after the catalogue loads
  btn.innerHTML = icon('search');
  $('noticeBtn').before(btn);
  btn.onclick = () => openSearch();
  on('me', () => {
    btn.hidden = !app.me || app.me.tier === 'geen';
    if (owner() !== searchOwner && el) {
      if (!el.hidden) closeSearch();
      inp.value = ''; searchOwner = '';
    }
  });

  el = Object.assign(document.createElement('div'), { id: 'srch', hidden: true });
  el.innerHTML = `<div class="srbox" role="dialog" aria-modal="true" aria-label="${uiAttribute('search.label')}" data-i18n-label="search.label">
    <div class="srin">${icon('search')}<input type="search" placeholder="${esc(tr('search.ph'))}" aria-label="${uiAttribute('search.label')}" data-i18n-ph="search.ph" data-i18n-label="search.label" autocomplete="off" role="combobox" aria-expanded="true" aria-controls="srList"><kbd>${uiText('uiShell.esc')}</kbd>
      <button class="srclose" type="button" aria-label="${esc(tr('common.close'))}" data-i18n-label="common.close">${icon('x')}</button></div>
    <div class="srlist" id="srList" role="listbox" aria-label="${uiAttribute('search.results')}" data-i18n-label="search.results"></div></div>`;
  document.body.append(el);
  inp = el.querySelector('input')!; list = el.querySelector('.srlist')!;
  el.querySelector<HTMLButtonElement>('.srclose')!.onclick = closeSearch;
  inp.oninput = () => search(160);
  el.addEventListener('mousedown', e => { if (e.target === el) closeSearch() });
  const openPill = (e: Event) => {
    const pill = (e.target as HTMLElement).closest<HTMLElement>('.tpill[data-href]');
    const row = pill?.closest<HTMLElement>('[data-i]');
    if (!pill || !row) return false;
    e.preventDefault(); e.stopPropagation();
    const prefix = hits[Number(row.dataset.i)].href.match(/^\/b\/[a-z0-9-]+(?=\/)/)?.[0] ?? '';
    go(prefix + pill.dataset.href);
    return true;
  };
  el.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && openPill(e)) return;
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSearch() }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
    else if (e.key === 'Enter' && !e.isComposing) {
      e.preventDefault();
      if (pending && !navigated) openWhenReady = true;
      else if (hits[sel]) go(hits[sel].href, hits[sel].place);
    }
  });
  list.addEventListener('click', e => {
    if (openPill(e)) return;
    const a = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[data-i]');
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault(); e.stopPropagation();
    go(hits[+a.dataset.i!].href, hits[+a.dataset.i!].place);
  });
  list.addEventListener('mousemove', e => {
    const a = (e.target as HTMLElement).closest<HTMLElement>('[data-i]');
    if (a && +a.dataset.i! !== sel) move(+a.dataset.i! - sel);
  });
  addEventListener('keydown', e => {
    // In a text area (the Overleg composer, the song editor) Ctrl/⌘ K stays the link shortcut.
    const t = e.target as HTMLElement;
    if (t.closest?.('textarea,[contenteditable=true]') && el.hidden) return;
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'k' && app.me) {
      e.preventDefault();
      if (el.hidden) openSearch(); else closeSearch();
    }
  }, true);
}

