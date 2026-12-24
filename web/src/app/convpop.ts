import { localizeLabel, t as uiText, uiAttribute } from './i18n.ts';
// Popovers of the conversation: the emoji picker (search in Dutch and
// English, categories, recently used) and the "Delen…" picker (search over
// the band's songs, setlists, upcoming events and recordings, shown with
// the same facts as their cards). Both float above the page next to the
// button that opened them, close on Escape or a click outside, and are fully
// keyboard driven.

import { esc, api, placePopup, may } from './core.ts';
import { icon } from './icons.ts';
import { emojis, searchEmoji, categories, recent, useEmoji, QUICK, type Emoji } from './emoji.ts';
import { clock, type CardRef } from './convtext.ts';
import { KIND_ICON, KIND_LABEL, EVENT_KIND, cardFacts, shortDay, type Card } from './convcards.ts';
import { isoLocal } from './quorum.ts';
import { takePills } from './takepills.ts';
import { takeName, takeLine } from '../music/takename.ts';

let closeOpen: (() => void) | null = null;

/** A floating panel near anchor (above it when there is room). */
function panel(anchor: HTMLElement, cls: string, label: string): { el: HTMLElement; close: () => void; place: () => void } {
  closeOpen?.();
  const el = document.createElement('div');
  el.className = `pop cvpop ${cls}`;
  el.setAttribute('role', 'dialog');
  el.setAttribute('aria-label', label);
  document.body.append(el);
  const back = document.activeElement as HTMLElement | null;
  const place = () => {
    const r = anchor.getBoundingClientRect(), w = el.offsetWidth, h = el.offsetHeight;
    const phone = innerWidth < 520;
    const above = r.top - h - 6, below = r.bottom + 6;
    placePopup(el, phone ? (innerWidth - w) / 2 : r.left, above >= 6 || below + h > innerHeight ? above : below);
  };
  const out = (e: Event) => { if (!el.contains(e.target as Node) && !anchor.contains(e.target as Node)) close() };
  const close = () => {
    el.remove(); document.removeEventListener('pointerdown', out, true); removeEventListener('resize', place);
    window.visualViewport?.removeEventListener('resize', place);
    window.visualViewport?.removeEventListener('scroll', place);
    if (closeOpen === close) closeOpen = null;
    if (document.activeElement === document.body || !document.activeElement) back?.focus({ preventScroll: true });
  };
  document.addEventListener('pointerdown', out, true);
  addEventListener('resize', place);
  window.visualViewport?.addEventListener('resize', place);
  window.visualViewport?.addEventListener('scroll', place);
  el.addEventListener('click', e => {
    if ((e.target as Element).closest('.cvpopclose')) { close(); anchor.focus({ preventScroll: true }) }
  });
  closeOpen = close;
  return { el, close, place };
}

export const closePopover = () => closeOpen?.();

/** Move between buttons of a grid/list with the arrow keys. */
function arrows(e: KeyboardEvent, items: HTMLElement[], cols: number): boolean {
  const i = items.indexOf(document.activeElement as HTMLElement);
  const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowDown' ? cols : e.key === 'ArrowUp' ? -cols : 0;
  if (!step) return false;
  e.preventDefault();
  const n = i < 0 ? (step > 0 ? 0 : items.length - 1) : Math.max(0, Math.min(items.length - 1, i + step));
  items[n]?.focus();
  return true;
}

let dismiss: string;
localizeLabel(() => { dismiss = `<button type="button" class="cvpopclose" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button>` });

/** The emoji picker. pick gets the emoji; it closes unless keepOpen. */
export function emojiPicker(anchor: HTMLElement, pick: (e: string) => void, title = 'Emoji kiezen') {
  const { el, close, place } = panel(anchor, 'cvemoji', title);
  const cats = categories();
  const btn = (x: Emoji | string) => {
    const e = typeof x === 'string' ? x : x.e, code = typeof x === 'string' ? emojis().find(y => y.e === x)?.code ?? '' : x.code;
    return `<button type="button" class="em" data-emoji="${esc(e)}" data-code="${esc(code)}" aria-label="${esc(code.replace(/_/g, ' ') || e)}">${e}</button>`;
  };
  el.innerHTML = `<div class="cvpopline"><input type="search" class="emq" placeholder="${uiAttribute('uiOverleg.zoekEmoji2')}" aria-label="${uiAttribute('uiOverleg.zoekEmoji')}" autocomplete="off">${dismiss}</div>
    <div class="emtabs" role="tablist" aria-label="${uiAttribute('uiOverleg.groepen')}">${[['recent', 'Recent'], ...cats.map(c => [c.id, c.label])].map(([id, l]) =>
      `<button type="button" role="tab" data-cat="${id}" aria-label="${esc(l)}" data-tip="${esc(l)}">${id === 'recent' ? icon('repeat') : emojis().find(x => x.cat === id)?.e ?? ''}</button>`).join('')}</div>
    <div class="emgrid" tabindex="-1"></div>
    <div class="emname small" aria-live="polite">&nbsp;</div>`;
  const grid = el.querySelector<HTMLElement>('.emgrid')!, q = el.querySelector<HTMLInputElement>('.emq')!, name = el.querySelector<HTMLElement>('.emname')!;
  const draw = () => {
    const v = q.value.trim();
    if (v) { const r = searchEmoji(v, 120); grid.innerHTML = r.length ? `<div class="emset">${r.map(btn).join('')}</div>` : `<p class="small">${uiText('uiOverleg.geenEmojiGevonden')}</p>`; return }
    const rec = recent();
    grid.innerHTML = `<h5 id="em-recent">${uiText('uiOverleg.recentGebruikt')}</h5><div class="emset">${(rec.length ? rec : QUICK).map(btn).join('')}</div>`
      + cats.map(c => `<h5 id="em-${c.id}">${esc(c.label)}</h5><div class="emset">${emojis().filter(x => x.cat === c.id).map(btn).join('')}</div>`).join('');
  };
  draw();
  place();
  if (!matchMedia('(pointer:coarse)').matches) q.focus({ preventScroll: true });
  q.oninput = () => { draw(); grid.scrollTop = 0 };
  const choose = (e: string) => { useEmoji(e); close(); pick(e) };
  el.onclick = ev => {
    const t = ev.target as HTMLElement;
    const b = t.closest<HTMLElement>('[data-emoji]');
    if (b) { choose(b.dataset.emoji!); return }
    const tab = t.closest<HTMLElement>('[data-cat]');
    if (tab) { q.value = ''; draw(); grid.querySelector<HTMLElement>(`#em-${tab.dataset.cat}`)?.scrollIntoView({ block: 'start' }) }
  };
  el.addEventListener('focusin', ev => { const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-emoji]'); if (b) name.textContent = `:${b.dataset.code}:` });
  el.addEventListener('pointerover', ev => { const b = (ev.target as HTMLElement).closest<HTMLElement>('[data-emoji]'); if (b) name.textContent = `:${b.dataset.code}:` });
  el.onkeydown = ev => {
    if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return }
    const items = [...grid.querySelectorAll<HTMLElement>('[data-emoji]')];
    if (document.activeElement === q) {
      if (ev.key === 'Enter') { ev.preventDefault(); if (items[0]) choose(items[0].dataset.emoji!); return }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); items[0]?.focus(); return }
      return;
    }
    if (ev.key === 'ArrowUp' && items.indexOf(document.activeElement as HTMLElement) < 8) { ev.preventDefault(); q.focus(); return }
    arrows(ev, items, 8);
  };
}

// ---------- Delen… ----------
/** off: why it cannot be shared yet (HTML), with the way to fix it; the row is shown but not picked. */
interface Opt { ref: CardRef; card: Card; label: string; search: string; pills?: string; off?: string }
type Filter = '' | CardRef['kind'];

// In a plein (pleinen.go pleinCardRef): the band's Openbare bevestigde gigs (promo, one a week; the others see the
// public agenda's fields, never the planner place) and the takes the band put
// in the hub. A bevestigd gig that is not Openbaar is listed but off, with
// one line why and the way to make it Openbaar (band leader, 20 Dec 2026),
// then songs (the others see scat).
async function pleinOptions(): Promise<Opt[]> {
  const [s, g, h] = await Promise.all([api<any[]>('GET', '/api/songs', undefined, true),
    api<{ id: number; day: string; part: string; start?: string; openbaar: boolean }[]>('GET', '/api/pleinen/promogigs', undefined, true), api<any[]>('GET', '/api/pleinen/hubtakes', undefined, true)]);
  const out: Opt[] = [];
  const add = (ref: CardRef, card: Card, label: string, off?: string) => out.push({ ref, card, label, off, search: [label, ...cardFacts(card)].join(' ').toLowerCase() });
  const why = (id: number, publicGig: boolean) => may('beheer')
    ? `${publicGig ? '' : `${uiText('uiOverleg.alleenOpenbareOptredensKunnenIn')} `}<a href="/scene/${id}?aankondigen=1" data-openbaar>${icon('globe')} ${publicGig ? uiText('firstday.notify') : uiText('uiBand.openbaarMaken2')}</a>`
    : uiText('uiOverleg.eenLidKanEenOpenbaar');
  for (const x of g.ok ? g.j : [])
    add({ kind: 'event', id: x.id, promo: true }, { kind: 'event', event_kind: 'optreden', day: x.day, start: x.start, part: x.part }, `${uiText('firstsub.gig')} ${shortDay(x.day)} (promo)`, why(x.id, x.openbaar));
  for (const x of h.ok ? h.j : []) {
    const t = x.subtitle ? `${x.title} · ${x.subtitle}` : x.title || uiText('context.take');
    add({ kind: 'recording', id: x.id }, { kind: 'recording', title: t, day: x.day, duration: x.duration, take: true }, t);
    add({ kind: 'recording', id: x.id, promo: true }, { kind: 'recording', title: t, day: x.day, duration: x.duration, take: true }, `${t} (promo)`);
  }
  // Songs last: a band's few gigs and hub takes (and why a gig is off) stay in the first rows of
  // Alles, never pushed past the list's 80 by a long song library.
  for (const x of s.ok ? s.j : []) if (!x.archived_at) add({ kind: 'song', id: x.id }, { kind: 'song', title: x.title || uiText('firstday.untitled'), artist: x.artist, key: x.key }, x.title || uiText('firstday.untitled'));
  return out;
}

// What may be shared mirrors the server (cards.go shareableRec): never a
// private round (a session source), not even by its uploader; a published take
// as itself (its only chapter is the take, so no second row); into a space
// only takes.
async function shareOptions(space: boolean): Promise<Opt[]> {
  const from = isoLocal(new Date(Date.now() - 7 * 864e5)), to = isoLocal(new Date(Date.now() + 180 * 864e5));
  const [s, l, p, rc] = await Promise.all([api<any[]>('GET', '/api/songs', undefined, true), api<any[]>('GET', '/api/setlists', undefined, true),
    api<{ events: any[] }>('GET', `/api/planner?from=${from}&to=${to}`, undefined, true), api<any[]>('GET', '/api/recordings', undefined, true)]);
  const out: Opt[] = [];
  const add = (ref: CardRef, card: Card, pills = '') => {
    const label = card.kind === 'event' ? `${EVENT_KIND[card.event_kind ?? ''] ?? uiText('firstday.event')} ${card.day ? shortDay(card.day) : ''}` : card.title || KIND_LABEL[card.kind];
    out.push({ ref, card, label, pills, search: [label, ...cardFacts(card)].join(' ').toLowerCase() });
  };
  const songTitle = (id: number) => (s.ok ? s.j : []).find((x: any) => x.id === id)?.title ?? '';
  for (const x of s.ok ? s.j : []) add({ kind: 'song', id: x.id }, { kind: 'song', title: x.title || uiText('firstday.untitled'), artist: x.artist, key: x.key, status: x.status });
  for (const x of l.ok ? l.j : []) add({ kind: 'setlist', id: x.id }, { kind: 'setlist', title: x.name || uiText('agenda.setlist'), songs: (x.items ?? x.body?.items ?? []).filter((i: any) => i.song).length || x.songs });
  for (const x of (p.ok ? p.j.events ?? [] : []).sort((a: any, b: any) => a.day.localeCompare(b.day)))
    add({ kind: 'event', id: x.id }, { kind: 'event', event_kind: x.kind, day: x.day, start: x.start, part: x.part, place: x.place });
  for (const x of rc.ok ? rc.j : []) {
    if (x.release_master || x.state === 'uploading' || x.visibility !== 'band' || (space && !x.take)) continue;
    // A take by its song (live) and subtitle, with its context pills (takename.ts, takepills.ts).
    const n = x.take && x.chapters?.[0] ? takeName(x.chapters[0], id => songTitle(id) || (id === x.song ? x.song_title : ''), x.name || uiText('firstcard.recording')) : { title: x.name || uiText('firstcard.recording'), subtitle: '' };
    add({ kind: 'recording', id: x.id }, { kind: 'recording', title: takeLine(n), day: x.day, duration: x.duration, take: !!x.take }, takePills({ ...x, song: x.take ? x.chapters?.[0]?.song : undefined, song_title: x.take ? n.title : undefined }, ['uploader']));
    if (!x.take) for (const ch of x.chapters ?? []) add({ kind: 'recording', id: x.id, chapter: ch.id }, { kind: 'recording', title: `${x.name || uiText('firstcard.recording')}: ${takeLine(takeName(ch, songTitle, clock(ch.start)))}`, day: x.day, chapter: ch });
  }
  return out;
}

/** "Delen…": pick a song, setlist, event or recording to share as a card. */
export async function sharePicker(anchor: HTMLElement, pick: (ref: CardRef, label: string) => void, mode: boolean | 'plein' = false) {
  const { el, close, place } = panel(anchor, 'cvshare', uiText('uiOverleg.delenInDitGesprek'));
  el.innerHTML = `<div class="cvpopline"><span>${uiText('firstguide.loading')}</span>${dismiss}</div>`;
  place();
  const plein = mode === 'plein', space = mode === true;
  const opts = plein ? await pleinOptions() : await shareOptions(space);
  if (!el.isConnected) return;
  let filter: Filter = '';
  const tabs: [Filter, string][] = plein ? [['', uiText('talk.all')], ['song', uiText('rail.liedjes')], ['event', uiText('firstday.gigs')], ['recording', uiText('convpop.hubTakes')]]
    : [['', uiText('talk.all')], ['song', uiText('rail.liedjes')], ['setlist', uiText('rail.setlijsten')], ['event', uiText('search.events')], ['recording', uiText('rail.opnames')]];
  el.innerHTML = `<div class="shhead"><div class="cvpopline"><b>${uiText('setlist.share')}</b>${dismiss}</div><span class="small">${plein ? uiText('uiOverleg.iedereenInDitPleinZiet') : space ? uiText('uiOverleg.deAndereBandZietAlleen') : uiText('uiOverleg.alsKaartInDitGesprek')}</span></div>
    <input type="search" placeholder="${uiAttribute('uiLiedjes.zoeken')}" aria-label="${uiAttribute('uiOverleg.zoekIetsOmTeDelen')}" autocomplete="off">
    <div class="seg shtabs" role="tablist" aria-label="${uiAttribute('firstday.type')}">${tabs.map(([k, l]) => `<button type="button" role="tab" data-f="${k}" aria-selected="${k === filter}" class="${k === filter ? 'on' : ''}">${l}</button>`).join('')}</div>
    <div class="plist shlist" role="listbox" aria-label="${uiAttribute('search.results')}"></div>`;
  const inp = el.querySelector('input')!, list = el.querySelector<HTMLElement>('.shlist')!;
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    const shown = opts.filter(o => (!filter || o.ref.kind === filter) && (!q || q.split(/\s+/).every(w => o.search.includes(w)))).slice(0, 80);
    list.innerHTML = shown.map((o, i) => o.off ? `<div role="option" class="shopt shoff" aria-disabled="true" data-off="${opts.indexOf(o)}">
      <span class="cvci">${icon(KIND_ICON[o.ref.kind])}</span><span class="grow"><b>${esc(o.label)}</b><span class="small">${esc([KIND_LABEL[o.ref.kind], ...cardFacts(o.card)].join(' · '))}</span><span class="small shwhy">${o.off}</span></span></div>`
      : `<button type="button" role="option" class="shopt" data-i="${opts.indexOf(o)}" aria-selected="${i === 0}">
      <span class="cvci">${icon(KIND_ICON[o.ref.kind])}</span><span class="grow"><b>${esc(o.label)}</b><span class="small">${esc([KIND_LABEL[o.ref.kind], ...cardFacts(o.card)].join(' · '))}</span>${o.pills ?? ''}</span></button>`).join('')
      || `<p class="small">${opts.length ? uiText('songs.nothingFound') : uiText('uiOverleg.nogNietsOmTeDelen')}</p>`;
    el.querySelectorAll<HTMLElement>('.shtabs button').forEach(b => { const on = b.dataset.f === filter; b.classList.toggle('on', on); b.setAttribute('aria-selected', String(on)) });
  };
  draw();
  place();
  if (!matchMedia('(pointer:coarse)').matches) inp.focus({ preventScroll: true });
  inp.oninput = draw;
  el.onclick = e => {
    const t = e.target as HTMLElement;
    const f = t.closest<HTMLElement>('[data-f]');
    if (f) { filter = f.dataset.f as Filter; draw(); if (!matchMedia('(pointer:coarse)').matches) inp.focus({ preventScroll: true }); return }
    if (t.closest('[data-openbaar]')) { close(); return } // the event opens its audience sheet
    const o = t.closest<HTMLElement>('[data-i]');
    if (o) { const x = opts[+o.dataset.i!]; close(); pick(x.ref, x.label) }
  };
  el.onkeydown = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); return }
    const items = [...list.querySelectorAll<HTMLElement>('[data-i]')];
    if (e.key === 'Enter' && document.activeElement === inp) { e.preventDefault(); items[0]?.click(); return }
    if (e.key === 'ArrowDown' && document.activeElement === inp) { e.preventDefault(); items[0]?.focus(); return }
    if (e.key === 'ArrowUp' && items.indexOf(document.activeElement as HTMLElement) === 0) { e.preventDefault(); inp.focus(); return }
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') arrows(e, items, 1);
  };
}
