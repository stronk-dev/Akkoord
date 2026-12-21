// "Wat we nodig hebben" (store/needs.go, DESIGN §10.6b, UX.md Sessies):
// the equipment a rehearsal needs from its room, derived on the server from
// who comes and what they play. The band profile lives in Band → Spullen,
// what a member brings in Ik → Mijn profiel, and a shared room's list in
// the rehearsal. Only the evening's changes are stored. The copied text for the room
// has counts and kinds, never names.
import { api, app, esc, full, owner, toast, copy, modal, may } from './core.ts';
import { icon } from './icons.ts';
import { onLive } from './live.ts';
import { roleIcon } from './roleicon.ts';
import { avatarStack } from './avatar.ts';
import { nightKey } from './mediapure.ts';
import { amount, andList, noun, roomText, sameLine, status, type NeedChanges, type NeedLine, type NeedsOp, type NeedWho } from './needstext.ts';

interface Attendee { id?: number; name: string; answer: string; counts: boolean; maybe?: boolean; override?: boolean; guest?: boolean }
interface Asked { at: number; by: number; name: string; text: string }
export interface NeedsView {
  event: number; day: string; part: string; start?: string; source: string;
  lines: NeedLine[]; removed: NeedLine[]; unmapped: string[]; attendees: Attendee[];
  kan: number; maybe: number; open: number; changes: NeedChanges; rev: number;
  carried?: { event: number; day: string }; room?: { id: number; name: string };
  asked?: Asked; changed_since_asked?: string[]; profile: boolean; members: Attendee[]; can_edit: boolean;
}
interface Kind { k: string; one: string; many: string; once?: boolean }
interface Item { k: string; n?: number; l?: string }
interface ProfileView {
  profile: { roles: Record<string, Item[]>; extras: Item[] }; rev: number; roles: string[]; kinds: Kind[];
  suggest: Record<string, Item[]>; plot?: { counts: Record<string, number>; profile: Record<string, number>; add: Item[] };
}

const fmtDay = (d: string) => new Date(d + 'T12:00').toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }).replace(/\./g, '');
const readonly = () => app.me?.band_status?.state === 'readonly';
const path = (id: number) => `/api/planner/events/${id}/needs`;
export const needsHref = (day: string, part: string, id: number) => `/opnames/sessie/${nightKey(day, part, id)}?deel=plan#needs`;

let kindCache: Promise<Kind[]> | null = null, kindOwner = '';
function kinds(): Promise<Kind[]> {
  if (!kindCache || kindOwner !== owner()) {
    kindOwner = owner();
    kindCache = api<ProfileView>('GET', '/api/needs/profile', undefined, true).then(r => r.ok ? r.j.kinds : []);
  }
  return kindCache;
}
const itemText = (it: Item, ks: Kind[]) => {
  const n = it.n || 1, k = ks.find(x => x.k === it.k);
  if (it.k === 'overig') return n === 1 ? it.l || '' : `${n}× ${it.l}`;
  if (!k) return it.k;
  return k.once && n === 1 ? k.one : `${n} ${n === 1 ? k.one : k.many}`;
};

// ---------- the block in the session ----------

const views = new WeakMap<HTMLElement, NeedsView>();
// A link to #needs (Vandaag, the planner chip) scrolls to the block once it loads.
let pendingScroll = false;

export function needsSlot(id: number) {
  return `<section class="ndBox" id="needs" data-event="${id}" aria-live="polite"><p class="small">Wat we nodig hebben laden…</p></section>`;
}

export async function showNeeds(box: HTMLElement) {
  const id = Number(box.dataset.event), who = owner();
  const r = await api<NeedsView>('GET', path(id), undefined, true);
  if (!box.isConnected || who !== owner()) return;
  if (!r.ok) { box.innerHTML = '<h3>Wat we nodig hebben</h3><p class="small">Niet bereikbaar. Probeer het later opnieuw.</p>'; return }
  draw(box, r.j);
  if ((location.hash === '#needs' || pendingScroll) && !box.dataset.scrolled) { pendingScroll = false; box.dataset.scrolled = '1'; box.scrollIntoView({ block: 'start' }) }
}

const ANSWER: Record<string, string> = { kan: 'kan', misschien: 'misschien', niet: 'kan niet', '': 'nog geen antwoord' };

function draw(box: HTMLElement, v: NeedsView) {
  views.set(box, v);
  const edit = v.can_edit && !readonly();
  const atRehearsal=!!box.parentElement?.querySelector('#afRooms');
  const maybeLines = v.lines.filter(l => (l.maybe ?? 0) > 0);
  const label = (l: NeedLine) => l.n ? amount(l, l.n) : 'Misschien ' + amount(l, l.maybe ?? 0);
  const row = (l: NeedLine) => `<li data-key="${esc(l.key)}" data-open="${l.open > 0}">
    <button type="button" class="ndLine" data-nd="line" ${edit ? '' : 'disabled'}>
      <span class="ndMark">${icon(l.open > 0 ? 'open' : 'check')}</span>
      <span class="ndWhat"><b>${esc(label(l))}</b>${l.n && l.maybe ? ` <span class="small">+${l.maybe} misschien</span>` : ''}${l.extra ? ' <span class="small">extra</span>' : ''}
        ${l.for.length ? `<small>${l.for.map(w => esc(w.name) + (w.maybe ? '*' : '')).join(', ')}</small>` : ''}${l.unused ? '<small class="ndUnused">Niemand meer die dit gebruikt</small>' : ''}</span>
      <span class="ndState">${esc(status(l))}</span></button></li>`;
  const text = roomText(v.lines, fmtDay(v.day), v.start || '', v.part, v.kan, v.maybe);
  const asked = v.asked ? new Date(v.asked.at * 1000).toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' }) : '';
  box.innerHTML = `<div class="ndHead"><h3>${icon('equipment')} Wat we nodig hebben</h3>
      ${v.lines.length ? `<span class="ndBadge" data-open="${v.open > 0}">${v.open ? v.open + ' regelen' : 'Geregeld'}</span>` : ''}</div>
    <p class="small">${v.kan} ${v.kan === 1 ? 'kan' : 'kunnen'}${v.maybe ? `, ${v.maybe} misschien` : ''} · wat ze spelen uit ${v.source === 'bezetting' ? 'de bezetting van de agenda' : 'de vaste rollen'}${v.room ? ` · gedeelde ruimte ${esc(v.room.name)}` : ''}</p>
    ${v.carried ? `<p class="small">Begint bij de lijst van de repetitie van ${esc(fmtDay(v.carried.day))}. Wat je weghaalt, blijft ook bij volgende repetities weg.</p>` : ''}
    ${!v.profile ? `<p class="ndWarn">${icon('warn')} <span>Nog niet ingesteld wat elke rol nodig heeft. ${may('beheer') ? '<a href="/band/spullen#needs">Instellen bij Band → Spullen</a>' : 'Een vast bandlid stelt dat in.'}</span></p>` :
      v.unmapped.length ? `<p class="ndWarn">${icon('warn')} <span>${v.unmapped.map(r => esc(r)).join(', ')}: wat is nodig? ${may('beheer') ? '<a href="/band/spullen#needs">Instellen</a>' : ''}</span></p>` : ''}
    ${v.asked && v.changed_since_asked?.length ? `<div class="ndChanged" role="status">${icon('warn')} <div><b>Gewijzigd sinds je het vroeg</b> <span class="small">(${esc(asked)}, ${esc(v.asked.name)})</span>
      <p>${esc(v.changed_since_asked.join(', '))}</p>${edit ? '<button class="sm pri" data-nd="copy">Nieuwe lijst kopiëren</button>' : ''}</div></div>` : ''}
    ${v.lines.length ? `<ul class="ndLines">${v.lines.map(row).join('')}</ul>` : `<p class="small">${v.profile ? 'Niets nodig voor deze avond.' : ''}</p>`}
    ${v.maybe && maybeLines.length ? `<p class="small">* zei misschien. Komen ze, dan ook ${esc(andList(maybeLines.map(l => amount({ ...l, without: [] }, l.maybe!))))}.</p>` : ''}
    ${v.removed.length ? `<details class="ndRemoved"><summary>Weggehaald voor deze avond (${v.removed.length})</summary><ul>${v.removed.map(l =>
      `<li data-key="${esc(l.key)}"><span>${esc(amount(l, l.n || 1))}</span>${edit ? '<button class="sm" data-nd="restore">Terugzetten</button>' : ''}</li>`).join('')}</ul></details>` : ''}
    <details class="ndWho"><summary>Wie telt mee</summary><ul>${v.attendees.map(a => `<li data-member="${a.id ?? 0}">
      <span><b>${esc(a.name)}</b> <span class="small">${a.guest ? 'invaller' : esc(ANSWER[a.answer] ?? a.answer)}</span></span>
      ${edit && !a.guest ? `<span class="seg" role="group" aria-label="Telt ${esc(a.name)} mee?">${[['true', 'Telt mee'], ['false', 'Telt niet'], ['', 'Volgens agenda']].map(([on, t]) =>
        `<button type="button" class="sm ${String(a.override ?? '') === on ? 'on' : ''}" aria-pressed="${String(a.override ?? '') === on}" data-nd="attend" data-on="${on}">${t}</button>`).join('')}</span>` :
        `<span class="small">${a.counts ? 'telt mee' : a.maybe ? 'misschien' : 'telt niet'}</span>`}</li>`).join('')}</ul></details>
    ${edit ? `<div class="row ndActions"><button type="button" class="sm" data-nd="extra">${icon('plus')} Extra</button>
      ${v.lines.length || atRehearsal ? `<button type="button" class="sm pri" data-nd="copy">${icon('copy')} ${atRehearsal?'Oefenruimte vragen':'Lijst voor de ruimte kopiëren'}</button>` : ''}</div>
      <div class="ndAsk" role="status" hidden>Gekopieerd. Gevraagd aan de ruimte? <button type="button" class="sm" data-nd="asked">Ja, gevraagd</button></div>` :
      '<p class="small">Wat je zelf meeneemt, zet je bij <a href="/ik/profiel#prBrings">Mijn profiel</a>.</p>'}
    ${v.asked ? `<p class="small ndAsked">Gevraagd op ${esc(asked)} door ${esc(v.asked.name)}.</p>` : ''}
    ${v.lines.length || atRehearsal ? `<details class="ndPreview"><summary>Voorbeeld van de tekst</summary><pre class="ndText">${esc(text)}</pre></details>` : ''}`;
}

async function send(box: HTMLElement, op: NeedsOp): Promise<boolean> {
  const v = views.get(box);
  if (!v || box.dataset.saving) return false;
  box.dataset.saving = '1';
  try {
    let r = await api<NeedsView & { current?: NeedsView }>('PUT', path(v.event), { rev: v.rev, op });
    if (r.status === 409 && r.j?.current) {
      const cur = r.j.current;
      // Another device saved first. Re-apply unless it changed this same line.
      if (sameLine(v.changes, cur.changes, op) || await modal({ title: 'Iemand anders paste deze regel net ook aan', note: 'Kies of jouw wijziging toch opgeslagen wordt.', ok: 'Mijne opslaan', cancel: 'Die van de ander houden' }) === true)
        r = await api('PUT', path(v.event), { rev: cur.rev, op });
      else { if (box.isConnected) draw(box, cur); return false }
    }
    if (!box.isConnected) return false;
    if (!r.ok) { toast(r.status === 403 ? 'Alleen vaste bandleden passen de lijst aan.' : 'Opslaan lukte niet. Probeer het opnieuw.', 5000, 'shake'); return false }
    draw(box, r.j);
    return true;
  } finally { delete box.dataset.saving }
}

function sheet(title: string, body: string) {
  const d = document.createElement('dialog');
  d.className = 'dlg ndSheet';
  d.setAttribute('aria-label', title);
  d.innerHTML = `<header class="jhead"><h2>${esc(title)}</h2><button type="button" aria-label="Sluiten" data-s="close">${icon('x')}</button></header>${body}`;
  document.body.append(d);
  d.onclose = () => d.remove();
  d.querySelector('[data-s=close]')!.addEventListener('click', () => d.close());
  d.showModal();
  return d;
}
const memberOptions = (v: NeedsView, sel = 0) => v.members.map(m => `<option value="${m.id}"${m.id === sel ? ' selected' : ''}>${esc(m.name)}</option>`).join('');

function lineSheet(box: HTMLElement, l: NeedLine) {
  const v = views.get(box)!;
  const extra = v.changes.extras?.find(x => x.id === l.extra);
  const manual = l.extra ? (extra?.who ? 'wij' : '') : v.changes.who?.[l.key] ? 'wij' : v.changes.room?.[l.key] ?? '';
  const how = manual === 'wij' || l.who ? 'wij' : manual === 'heeft' || manual === 'navragen' ? manual : l.room === 'heeft' ? 'heeft' : 'open';
  const radio = (value: string, text: string, extraHtml = '') => `<label class="ndRadio"><input type="radio" name="how" value="${value}"${how === value ? ' checked' : ''}> ${text}${extraHtml}</label>`;
  const d = sheet(amount(l, l.n || 1), `<form method="dialog" class="ndForm">
    ${l.unused ? '<p class="small ndUnused">Niemand meer die dit gebruikt. Haal het weg als het niet meer nodig is.</p>' : ''}
    ${l.for.length ? `<p class="small">Nodig voor: ${l.for.map(w => esc(w.name) + (w.maybe ? ' (misschien)' : '')).join(', ')}</p>` : ''}
    ${l.brought.length && !l.who ? `<p class="small">${esc(andList(l.brought.map(w => w.name)))} neemt zelf mee.</p>` : ''}
    <div class="ndCount"><span>Aantal deze avond</span><button type="button" class="sm" data-step="-1" aria-label="Eén minder">−</button><output>${l.n}</output><button type="button" class="sm" data-step="1" aria-label="Eén meer">+</button></div>
    <fieldset><legend>Wie regelt het?</legend>
      ${radio('heeft', v.room ? `De ruimte heeft het${l.room_has ? ` (${l.room_has} in ${esc(v.room.name)})` : ''}` : 'De ruimte heeft het')}
      ${radio('navragen', 'Navragen bij de ruimte')}
      ${radio('open', 'Nog regelen')}
      ${radio('wij', 'Nemen we mee:', ` <select name="who" aria-label="Wie neemt het mee">${memberOptions(v, l.who || extra?.who || app.me?.id || 0)}</select>`)}
    </fieldset>
    ${v.day >= new Date().toISOString().slice(0, 10) ? `<p class="small"><a href="/band/spullen?dag=${v.day}" data-gear-day>${icon('equipment')} Band-spullen lenen voor ${esc(fmtDay(v.day))}</a></p>` : ''}
    <p class="small">Alleen voor deze avond. Het bandprofiel blijft zoals het is.</p>
    <div class="row"><button class="pri" value="save">Opslaan</button>
      ${!l.extra && (l.edited || v.changes.room?.[l.key] || v.changes.who?.[l.key]) ? '<button value="reset">Terug naar afgeleid</button>' : ''}
      <button value="remove">Weghalen voor deze avond</button></div></form>`);
  let n = l.n;
  const out = d.querySelector('output')!;
  d.addEventListener('click', e => {
    const step = (e.target as Element).closest<HTMLElement>('[data-step]');
    if (step) { n = Math.max(0, Math.min(50, n + Number(step.dataset.step))); out.textContent = String(n) }
  });
  d.querySelector('select')!.addEventListener('change', () => { d.querySelector<HTMLInputElement>('input[value=wij]')!.checked = true });
  d.querySelector('[data-gear-day]')?.addEventListener('click', () => d.close());
  d.querySelector('form')!.addEventListener('submit', async e => {
    e.preventDefault();
    const act = (e.submitter as HTMLButtonElement | null)?.value || 'save';
    const f = new FormData(d.querySelector('form')!), pick = String(f.get('how')), who = Number(f.get('who'));
    d.close();
    if (l.extra && extra) {
      if (act === 'remove') { await send(box, { op: 'unextra', id: l.extra }); return }
      await send(box, { op: 'extra', id: l.extra, item: { k: extra.k, l: extra.l, n: Math.max(1, n) }, member: pick === 'wij' ? who : 0 });
      if (pick !== 'wij') await send(box, { op: 'room', key: l.key, state: pick === 'open' ? (v.room ? 'niet' : '') : pick });
      return;
    }
    if (act === 'remove') { await send(box, { op: 'remove', key: l.key }); return }
    const ops: NeedsOp[] = [];
    if (act === 'reset') {
      if (l.edited) ops.push({ op: 'count', key: l.key, n: null });
      if (v.changes.room?.[l.key]) ops.push({ op: 'room', key: l.key, state: '' });
      if (v.changes.who?.[l.key]) ops.push({ op: 'who', key: l.key, member: 0 });
    } else {
      if (n !== l.n) ops.push({ op: 'count', key: l.key, n });
      if (pick === 'wij') { if (v.changes.who?.[l.key] !== who) ops.push({ op: 'who', key: l.key, member: who }) }
      else {
        if (v.changes.who?.[l.key]) ops.push({ op: 'who', key: l.key, member: 0 });
        const state = pick === 'open' ? (v.room ? 'niet' : '') : pick;
        if ((v.changes.room?.[l.key] ?? '') !== state) ops.push({ op: 'room', key: l.key, state });
      }
    }
    for (const op of ops) if (!await send(box, op)) return;
  });
}

async function extraSheet(box: HTMLElement) {
  const v = views.get(box)!, ks = (await kinds()).filter(k => k.k !== 'overig');
  const d = sheet('Extra voor deze avond', `<form method="dialog" class="ndForm">
    <label>Wat<select name="k">${ks.map(k => `<option value="${k.k}">${esc(k.one)}</option>`).join('')}<option value="overig" selected>Iets anders…</option></select></label>
    <label data-label>Omschrijving<input name="l" maxlength="40" placeholder="Bijv. congas" autocomplete="off"></label>
    <label>Aantal<input name="n" type="number" min="1" max="50" value="1"></label>
    <label>Wie regelt het?<select name="who"><option value="0">Vragen aan de ruimte</option>${v.members.map(m => `<option value="${m.id}">${esc(m.name)} neemt mee</option>`).join('')}</select></label>
    <p class="small">Een extra blijft bij volgende repetities staan tot je hem weghaalt.</p>
    <div class="row"><button class="pri" value="save">Toevoegen</button><button value="" formnovalidate>Annuleren</button></div></form>`);
  const kind = d.querySelector<HTMLSelectElement>('[name=k]')!, label = d.querySelector<HTMLElement>('[data-label]')!;
  const sync = () => { label.hidden = kind.value !== 'overig'; label.querySelector('input')!.required = kind.value === 'overig' };
  kind.onchange = sync; sync();
  label.querySelector('input')!.focus();
  d.querySelector('form')!.addEventListener('submit', async e => {
    e.preventDefault();
    if ((e.submitter as HTMLButtonElement | null)?.value !== 'save') { d.close(); return }
    const f = new FormData(d.querySelector('form')!);
    d.close();
    await send(box, { op: 'extra', item: { k: String(f.get('k')), l: String(f.get('l') || ''), n: Number(f.get('n')) || 1 }, member: Number(f.get('who')) });
  });
}

async function onClick(e: Event) {
  const b = (e.target as Element).closest<HTMLElement>('[data-nd]');
  const box = b?.closest<HTMLElement>('.ndBox');
  if (!b || !box) return;
  const v = views.get(box);
  if (!v) return;
  const key = b.closest<HTMLElement>('[data-key]')?.dataset.key ?? '';
  switch (b.dataset.nd) {
    case 'line': { const l = v.lines.find(x => x.key === key); if (l) lineSheet(box, l); break }
    case 'restore': await send(box, { op: 'restore', key }); break;
    case 'attend': {
      const on = b.dataset.on;
      await send(box, { op: 'attend', member: Number(b.closest<HTMLElement>('[data-member]')!.dataset.member), on: on === '' ? null : on === 'true' });
      box.querySelector<HTMLDetailsElement>('.ndWho')!.open = true;
      break;
    }
    case 'extra': await extraSheet(box); break;
    case 'copy': {
      const text = roomText(v.lines, fmtDay(v.day), v.start || '', v.part, v.kan, v.maybe);
      box.dataset.copied = text;
      if (await copy(text)) toast('Gekopieerd: plak het in een bericht of mail aan de ruimte.', 5000, 'nod');
      else { const p = box.querySelector<HTMLDetailsElement>('.ndPreview'); if (p) p.open = true; toast('Kopiëren lukte niet. Selecteer de tekst in het voorbeeld.') }
      const ask = box.querySelector<HTMLElement>('.ndAsk');
      if (ask) { ask.hidden = false; ask.querySelector('button')!.focus() }
      break;
    }
    case 'asked': {
      const r = await api<NeedsView>('POST', path(v.event) + '/asked', { text: box.dataset.copied || roomText(v.lines, fmtDay(v.day), v.start || '', v.part, v.kan, v.maybe) });
      if (r.ok && box.isConnected) { draw(box, r.j); toast('Bewaard: zo zie je wat er verandert sinds je het vroeg.', 4000, 'nod') }
      else toast('Bewaren lukte niet.', 4000, 'shake');
      break;
    }
  }
}

// ---------- Band → Spullen: the band profile ----------

let profileTurn = 0;
export async function showNeedsProfile(box: HTMLElement) {
  const n = ++profileTurn, who = owner();
  const [r, up] = await Promise.all([api<ProfileView>('GET', '/api/needs/profile', undefined, true), api<NeedsView[]>('GET', '/api/needs/upcoming', undefined, true)]);
  if (n !== profileTurn || who !== owner() || !box.isConnected) return;
  if (!r.ok) { box.innerHTML = ''; return }
  upcoming.set(box, up.ok ? up.j : []);
  drawProfile(box, r.j);
  if (location.hash === '#needs' && !box.dataset.scrolled) { box.dataset.scrolled = '1'; box.querySelector('#needs')?.scrollIntoView({ block: 'start' }) }
}

// ---------- Band → Spullen: who brings what to the next rehearsals ----------

const upcoming = new WeakMap<HTMLElement, NeedsView[]>();
/** Who takes a line along: the member set for it, else who brings their own. */
function bringers(v: NeedsView, l: NeedLine): NeedWho[] {
  if (l.who) { const m = v.members.find(x => x.id === l.who); return m ? [{ id: l.who, name: m.name }] : [] }
  return l.brought;
}
function nightCard(v: NeedsView) {
  const coming = v.attendees.filter(a => a.counts);
  const row = (l: NeedLine) => {
    const who = bringers(v, l), open = l.open > 0;
    const state = who.length && !open ? `${avatarStack(who.map(w => ({ id: w.id ?? 0, name: w.name })), 22, 4)}<span>${esc(andList(who.map(w => w.name)))}</span>` : `<span>${esc(status(l))}</span>`;
    return `<li data-key="${esc(l.key)}" data-open="${open}"><span class="ndMark">${icon(open ? 'open' : 'check')}</span>
      <span class="ndWhat">${esc(l.n ? amount(l, l.n) : 'Misschien ' + amount(l, l.maybe ?? 0))}</span><span class="ndWho2">${state}</span></li>`;
  };
  return `<article class="ndNight" data-event="${v.event}">
    <a class="ndNightHead" href="${needsHref(v.day, v.part, v.event)}"><span class="ndDate"><b>${esc(fmtDay(v.day))}</b><span class="small">${esc(v.start || (v.part === 'middag' ? 'middag' : 'avond'))}</span></span>
      <span class="ndComing">${avatarStack(coming.map(a => ({ id: a.id ?? 0, name: a.name })), 24, 6)}<span class="small">${coming.length} ${coming.length === 1 ? 'komt' : 'komen'}</span></span>
      ${v.lines.length ? `<span class="ndBadge" data-open="${v.open > 0}">${v.open ? v.open + ' regelen' : 'Geregeld'}</span>` : ''}</a>
    ${v.lines.length ? `<ul class="ndCheck">${v.lines.map(row).join('')}</ul>` : v.profile ? '<p class="small ndNone">Niets nodig voor deze avond.</p>' : ''}
  </article>`;
}
function upcomingHtml(box: HTMLElement) {
  const list = upcoming.get(box) ?? [];
  return `<section class="ndUp" id="wieneemtwat" aria-labelledby="ndUpH"><h3 id="ndUpH">${icon('equipment')} Wie neemt wat mee</h3>
    ${list.length ? `<p class="small">${list.some(v => v.profile) ? 'De komende repetities: wat er nodig is voor wie komt, en wie het meeneemt. Tik een avond aan om het te regelen.'
        : 'De komende repetities en wie er komt. Stel hieronder in wat elke rol nodig heeft; dan zie je hier per avond wie wat meeneemt.'}</p>
      <div class="ndNights">${list.map(nightCard).join('')}</div>`
      : '<p class="small">Geen repetitie in de komende twee weken. Zodra er een in de agenda staat, zie je hier wie wat meeneemt.</p>'}</section>`;
}

const profiles = new WeakMap<HTMLElement, ProfileView>();
function drawProfile(box: HTMLElement, p: ProfileView) {
  profiles.set(box, p);
  const edit = may('beheer') && !readonly();
  const ks = p.kinds;
  const roleRow = (r: string) => {
    const items = p.profile.roles[r], sugg = p.suggest[r];
    const text = !items ? 'nog niet ingesteld' + (sugg ? ` · voorstel: ${sugg.map(i => itemText(i, ks)).join(', ')}` : '') : items.length ? items.map(i => itemText(i, ks)).join(', ') : 'niets nodig';
    return `<li class="ndRole" data-role="${esc(r)}" data-set="${!!items}"><span class="ndRoleName">${roleIcon(r)}${esc(r)}</span><span class="small">${esc(text)}</span>
      ${edit ? `<button type="button" class="sm" data-np="edit">${items ? 'Aanpassen' : 'Instellen'}</button>` : ''}<div class="ndEditor" hidden></div></li>`;
  };
  const plot = p.plot;
  const open = Object.keys(p.suggest);
  box.innerHTML = `${upcomingHtml(box)}<section class="ndProfile" id="needs"><h3>Wat we meestal nodig hebben</h3>
    <p class="small">Geldt voor elke repetitie: per rol wat iemand nodig heeft die komt. Per avond pas je het aan in de sessie. Eén microfoon per persoon met zang of backings, één drumstel per avond.</p>
    ${edit && open.length ? `<div class="ndSuggest" role="group" aria-label="Voorstellen"><span><b>${open.length === 1 ? '1 rol' : open.length + ' rollen'} nog niet ingesteld</b><span class="small"> · ${esc(andList(open))}. Neem de voorstellen over en pas daarna aan wat anders is.</span></span>
      <button type="button" class="sm pri" data-np="suggested">${icon('check')} Voorstellen overnemen</button></div>` : ''}
    <h4>Per rol</h4>${p.roles.length ? `<ul class="ndRoles">${p.roles.map(roleRow).join('')}</ul>` : '<p class="small">Nog geen rollen in de band. Leden zetten hun rollen bij Mijn profiel.</p>'}
    <h4>Altijd erbij</h4><ul class="ndRoles"><li class="ndRole" data-role="" data-set="true"><span class="ndRoleName">Vast</span><span class="small">${esc(p.profile.extras.map(i => itemText(i, ks)).join(', ') || 'Niets vast, bijv. monitors of een stekkerdoos.')}</span>
      ${edit ? '<button type="button" class="sm" data-np="edit">Aanpassen</button>' : ''}<div class="ndEditor" hidden></div></li></ul>
    ${plot ? `<div class="ndPlot"><p class="small">Volgens het podiumplan: ${esc(Object.entries(plot.counts).map(([k, n]) => { const kd = ks.find(x => x.k === k); return kd ? `${n} ${n === 1 ? kd.one : kd.many}` : '' }).filter(Boolean).join(', '))}.</p>
      ${plot.add.length ? `<p class="small">Meer dan het profiel bij de hele band: ${esc(plot.add.map(i => itemText(i, ks)).join(', '))}. Overnemen zet dat bij Altijd erbij.</p>${edit ? '<button type="button" class="sm" data-np="plot">Overnemen uit podiumplan</button>' : ''}` :
        '<p class="small">Het profiel dekt het podiumplan.</p>'}</div>` : ''}</section>`;
}

function editorHtml(items: Item[], ks: Kind[], role: boolean) {
  const opt = (it: Item) => ks.map(k => `<option value="${k.k}"${k.k === it.k ? ' selected' : ''}>${esc(k.k === 'overig' ? 'Iets anders…' : k.one)}</option>`).join('');
  const row = (it: Item) => `<div class="ndItem"><select name="k" aria-label="Wat">${opt(it)}</select>
    <input name="l" maxlength="40" placeholder="Wat?" aria-label="Omschrijving" value="${esc(it.l ?? '')}"${it.k === 'overig' ? '' : ' hidden'}>
    <input name="n" type="number" min="1" max="50" value="${it.n || 1}" aria-label="Aantal"><button type="button" class="sm" data-np="del" aria-label="Weghalen">${icon('x')}</button></div>`;
  return `<form class="ndItems">${items.map(row).join('')}<template>${row({ k: role ? 'versterker:gitaar' : 'monitor', n: 1 })}</template>
    <button type="button" class="sm" data-np="add">${icon('plus')} Iets toevoegen</button>
    <div class="row"><button class="sm pri" value="save">Opslaan</button>${role ? '<button class="sm" value="none">Niets nodig</button>' : ''}<button type="button" class="sm" data-np="cancel">Annuleren</button></div></form>`;
}
const readItems = (f: HTMLElement): Item[] => [...f.querySelectorAll<HTMLElement>('.ndItem')].map(row => ({
  k: row.querySelector<HTMLSelectElement>('[name=k]')!.value, n: Number(row.querySelector<HTMLInputElement>('[name=n]')!.value) || 1,
  l: row.querySelector<HTMLInputElement>('[name=l]')!.value.trim() || undefined,
}));

async function saveProfile(box: HTMLElement, body: Record<string, unknown>, part: (p: ProfileView) => unknown): Promise<boolean> {
  const p = profiles.get(box)!;
  let r = await api<ProfileView & { current?: ProfileView }>('PUT', '/api/needs/profile', { ...body, rev: p.rev });
  if (r.status === 409 && r.j?.current) {
    const cur = r.j.current;
    if (JSON.stringify(part(p) ?? null) === JSON.stringify(part(cur) ?? null)) r = await api('PUT', '/api/needs/profile', { ...body, rev: cur.rev });
    else { drawProfile(box, cur); toast('Iemand anders paste dit net aan. Bekijk het en sla opnieuw op.', 6000, 'shake'); return false }
  }
  if (!r.ok) { toast(r.status === 400 ? 'Controleer de regels: elke regel een soort en een aantal.' : 'Opslaan lukte niet.', 5000, 'shake'); return false }
  kindCache = null;
  if (box.isConnected) drawProfile(box, r.j);
  return true;
}

function onProfileClick(e: Event) {
  const b = (e.target as Element).closest<HTMLElement>('[data-np]');
  const box = b?.closest<HTMLElement>('#bNeeds');
  if (!b || !box) return;
  const p = profiles.get(box);
  if (!p) return;
  const li = b.closest<HTMLElement>('.ndRole'), ed = li?.querySelector<HTMLElement>('.ndEditor');
  switch (b.dataset.np) {
    case 'edit': {
      if (!li || !ed) return;
      const role = li.dataset.role!;
      const items = role ? p.profile.roles[role] ?? p.suggest[role] ?? [] : p.profile.extras;
      ed.innerHTML = editorHtml(items, p.kinds, !!role); ed.hidden = false; b.hidden = true;
      ed.querySelector<HTMLElement>('select,button')?.focus();
      break;
    }
    case 'add': { const f = b.closest('form')!; b.before((f.querySelector('template') as HTMLTemplateElement).content.cloneNode(true)); break }
    case 'del': b.closest('.ndItem')?.remove(); break;
    case 'cancel': drawProfile(box, p); break;
    case 'plot': void saveProfile(box, { plot: true }, x => x.profile.extras); break;
    case 'suggested': void saveProfile(box, { suggested: true }, x => x.profile.roles).then(ok => ok && toast('Voorstellen overgenomen. Pas per rol aan wat bij jullie anders is.', 5000, 'nod')); break;
  }
}

// ---------- Ik → Mijn profiel: what I bring ----------

interface BringRole { role: string; usual: boolean; set: boolean; options: { k: string; label: string }[]; brings: string[] }
export async function showBrings(box: HTMLElement) {
  if (!full()) { box.innerHTML = ''; return } // only a lid or invaller brings gear to a rehearsal
  const who = owner();
  const r = await api<BringRole[]>('GET', '/api/needs/brings', undefined, true);
  if (!box.isConnected || who !== owner() || !r.ok) return;
  box.innerHTML = r.j.length ? `<h3>Wat neem je zelf mee?</h3>
    <p class="small">Per rol. Wat je aanvinkt, vraagt de band niet aan de oefenruimte. Alleen jij past dit aan.</p>
    ${r.j.map(b => `<fieldset class="ndBring" data-role="${esc(b.role)}"><legend>${roleIcon(b.role)}${esc(b.role)}${b.usual ? '' : ' <span class="small">soms</span>'}</legend>
      ${b.options.length ? b.options.map(o => `<label><input type="checkbox" value="${esc(o.k)}"${b.brings.includes(o.k) ? ' checked' : ''}> ${esc(o.label)}</label>`).join('') :
        `<span class="small">${b.set ? 'Hiervoor is niets nodig.' : 'De band heeft nog niet ingesteld wat hiervoor nodig is.'}</span>`}</fieldset>`).join('')}` : '';
}
// One save per role at a time; quick ticks send the latest state afterwards.
async function onBringChange(e: Event) {
  const input = (e.target as Element).closest<HTMLInputElement>('.ndBring input');
  if (!input) return;
  const set = input.closest<HTMLElement>('.ndBring')!, box = set.closest<HTMLElement>('#prBrings')!;
  if (set.dataset.saving) { set.dataset.again = '1'; return }
  set.dataset.saving = '1';
  try {
    do {
      delete set.dataset.again;
      const kinds = [...set.querySelectorAll<HTMLInputElement>('input:checked')].map(i => i.value);
      const r = await api('PUT', '/api/needs/brings', { role: set.dataset.role, kinds });
      if (!r.ok) { toast('Opslaan lukte niet.', 4000, 'shake'); void showBrings(box); return }
    } while (set.dataset.again);
  } finally { delete set.dataset.saving }
}

// ---------- Rehearsal: what stands in a shared room ----------

export async function fillRoomGear(root: HTMLElement) {
  const boxes = [...root.querySelectorAll<HTMLElement>('.ndRoomGear')];
  if (!boxes.length) return;
  const ks = await kinds();
  for (const el of boxes) {
    const gear: Item[] = JSON.parse(el.dataset.gear || '[]');
    el.innerHTML = `<h4>Wat staat er</h4><p>${esc(gear.map(i => itemText(i, ks)).join(', ') || 'Nog niets ingevuld.')}</p>
      <p class="small">Eén lijst voor de ruimte: elke band in deze ruimte ziet en wijzigt hem. Wat jullie zelf meenemen en wie er komt, zien de andere bands niet.</p>
      ${may('beheer') && !readonly() ? `<details><summary>Aanpassen</summary>${editorHtml(gear, ks, false).replace('<button class="sm" value="none">Niets nodig</button>', '').replace(/<button type="button" class="sm" data-np="cancel">Annuleren<\/button>/, '')}</details>` : ''}`;
  }
  if (root.dataset.gearBound) return;
  root.dataset.gearBound = '1';
  root.addEventListener('click', e => {
    const b = (e.target as Element).closest<HTMLElement>('.ndRoomGear [data-np]');
    if (!b) return;
    if (b.dataset.np === 'add') { const f = b.closest('form')!; b.before((f.querySelector('template') as HTMLTemplateElement).content.cloneNode(true)) }
    if (b.dataset.np === 'del') b.closest('.ndItem')?.remove();
  });
  root.addEventListener('change', e => itemKind(e));
  root.addEventListener('submit', async e => {
    const f = (e.target as Element).closest<HTMLFormElement>('.ndRoomGear form');
    if (!f) return;
    e.preventDefault(); e.stopPropagation();
    const el = f.closest<HTMLElement>('.ndRoomGear')!;
    const r = await api('PUT', `/api/rooms/${el.dataset.room}/gear`, { rev: Number(el.dataset.rev), gear: readItems(f) });
    if (r.status === 409) { toast('Een andere band paste de lijst net aan. Bekijk hem en probeer het opnieuw.', 6000, 'shake'); root.dispatchEvent(new Event('rooms-reload')); return }
    if (!r.ok) { toast(r.status === 400 ? 'Controleer de regels: elke regel een soort en een aantal.' : 'Opslaan lukte niet.', 5000, 'shake'); return }
    toast('Bewaard voor iedereen in deze ruimte.', 4000, 'nod');
    root.dispatchEvent(new Event('rooms-reload'));
  }, true);
}
function itemKind(e: Event) {
  const sel = (e.target as Element).closest<HTMLSelectElement>('.ndItem [name=k]');
  if (!sel) return;
  const label = sel.parentElement!.querySelector<HTMLInputElement>('[name=l]')!;
  label.hidden = sel.value !== 'overig';
  if (!label.hidden) label.focus();
}

// ---------- Planner chip and Vandaag ----------

/** Fill the "Spullen" chips on rehearsal cards (Planner day panel). */
export async function fillNeedsChips(root: HTMLElement) {
  for (const a of root.querySelectorAll<HTMLAnchorElement>('[data-needs]:not([data-filled])')) {
    a.dataset.filled = '1';
    const r = await api<NeedsView>('GET', path(Number(a.dataset.needs)), undefined, true);
    if (!a.isConnected || !r.ok || !r.j.lines.length) continue;
    a.innerHTML = `${icon('equipment')} ${r.j.open ? `Spullen: ${r.j.open} regelen` : 'Spullen geregeld'}`;
    a.dataset.open = String(r.j.open > 0);
    a.hidden = false;
  }
}

export interface NeedsTask { event: number; day: string; part: string; open: number }
export const taskTitle = (t: NeedsTask) => 'Spullen regelen · ' + fmtDay(t.day);
export const taskHint = (t: NeedsTask) => `${t.open} nog te regelen voor de repetitie`;

export function initNeeds() {
  const style = document.createElement('style'); style.textContent = styles; document.head.append(style);
  document.addEventListener('click', e => {
    if ((e.target as Element).closest?.('a[href*="deel=plan#needs"]')) pendingScroll = true;
    void onClick(e); onProfileClick(e);
  });
  document.addEventListener('change', e => { void onBringChange(e); itemKind(e) });
  document.addEventListener('submit', e => {
    const f = (e.target as Element).closest<HTMLFormElement>('#bNeeds .ndItems');
    if (!f) return;
    e.preventDefault();
    const box = f.closest<HTMLElement>('#bNeeds')!, role = f.closest<HTMLElement>('.ndRole')!.dataset.role!;
    const none = (e.submitter as HTMLButtonElement | null)?.value === 'none';
    const items = none ? [] : readItems(f);
    if (role) void saveProfile(box, { role, items }, p => p.profile.roles[role]);
    else void saveProfile(box, { extras: items }, p => p.profile.extras);
  });
  onLive(e => {
    if (e.type !== 'changed' || !['planner', 'needs', 'agenda', 'songroles', 'members', 'rooms', 'setlists'].includes(e.topic ?? '')) return;
    const box = document.querySelector<HTMLElement>('.view.active .ndBox') ?? document.querySelector<HTMLElement>('.ndBox');
    if (box && !box.dataset.saving && !document.querySelector('dialog.ndSheet')) void showNeeds(box);
    const prof = document.querySelector<HTMLElement>('#bNeeds');
    if (prof && !prof.hidden && !prof.querySelector('.ndEditor:not([hidden])') && ['needs', 'members', 'stageplot', 'planner', 'agenda', 'songroles'].includes(e.topic ?? '')) void showNeedsProfile(prof);
  });
}

const styles = `
.ndBox{container-type:inline-size;display:grid;gap:10px;padding:14px;border:1px solid var(--line);border-radius:14px;background:var(--bg);margin:10px 0;scroll-margin-top:70px}
.ndBox h3,.ndProfile h3{margin:0;display:flex;align-items:center;gap:8px}
.ndBox p{margin:0}
.ndHead{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.ndBadge{padding:4px 10px;border-radius:20px;font-size:13px;font-weight:600;color:light-dark(#216036,#91e8a9);background:light-dark(#e9f5e9,#183321)}
.ndBadge[data-open=true]{color:var(--accent-text);background:var(--card)}
.ndLines{list-style:none;margin:0;padding:0;display:grid;gap:4px}
.ndLine{width:100%;min-height:48px;display:grid;grid-template-columns:auto 1fr auto;gap:10px;align-items:center;text-align:left;padding:8px 10px;border-radius:10px;border:1px solid var(--line);background:var(--card);color:inherit}
.ndLine:disabled{opacity:1;cursor:default}
.ndLine small{display:block;color:var(--mut)}
.ndWhat{min-width:0;overflow-wrap:anywhere}
.ndLines [data-open=true] .ndMark,.ndLines [data-open=true] .ndState{color:var(--accent-text)}
.ndState{font-size:14px;text-align:right}
.ndUnused{color:var(--warn,#b3541e);font-weight:600}
.ndWarn,.ndChanged{display:flex;gap:8px;align-items:flex-start;padding:8px 10px;border-radius:10px;background:var(--card)}
.ndChanged{border:1px solid var(--accent-text)}
.ndChanged p{margin:4px 0 8px}
.ndWho ul,.ndRemoved ul{list-style:none;padding:0;margin:6px 0 0;display:grid;gap:6px}
.ndWho li,.ndRemoved li{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.ndBox summary,.ndRoomGear summary{cursor:pointer;min-height:40px;display:flex;align-items:center}
.ndText{white-space:pre-wrap;font:inherit;font-size:14px;background:var(--card);padding:10px;border-radius:10px;margin:6px 0 0}
.ndActions button,.ndAsk button,.ndBox .seg button{min-height:44px}
.ndSheet{max-width:min(480px,calc(100vw - 24px))}
.ndForm{display:grid;gap:12px}
.ndForm label{display:grid;gap:4px}
.ndForm :is(input,select){min-height:44px;font-size:16px}
.ndForm fieldset{display:grid;gap:6px;border:1px solid var(--line);border-radius:10px;padding:10px}
.ndRadio{display:flex!important;align-items:center;gap:8px;flex-wrap:wrap;min-height:40px}
.ndRadio input{min-height:auto;width:20px;height:20px}
.ndCount{display:flex;align-items:center;gap:10px}
.ndCount span{flex:1}
.ndCount output{min-width:2ch;text-align:center;font-weight:700;font-size:18px}
.ndCount button{min-width:44px;min-height:44px}
#bNeeds{scroll-margin-top:70px}
.ndUp{display:grid;gap:8px;padding-bottom:14px;margin-bottom:12px;border-bottom:1px solid var(--line)}
.ndUp h3{margin:0;display:flex;align-items:center;gap:8px}
.ndUp p{margin:0}
.ndNights{display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}
.ndNight{border:1px solid var(--line);border-radius:12px;background:var(--bg);overflow:hidden}
.ndNightHead{display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:10px 12px;color:inherit;text-decoration:none;min-height:48px}
.ndNightHead:not(:last-child){border-bottom:1px solid var(--line)}
.ndNone{padding:8px 12px}
.ndNightHead:hover{background:var(--card)}
.ndDate{display:grid;line-height:1.2;min-width:84px}
.ndComing{display:flex;align-items:center;gap:6px;flex:1}
.ndCheck{list-style:none;margin:0;padding:4px 12px 8px;display:grid}
.ndCheck li{display:grid;grid-template-columns:auto minmax(0,1fr) auto;gap:8px;align-items:center;min-height:38px;border-bottom:1px dashed var(--line)}
.ndCheck li:last-child{border-bottom:0}
.ndCheck .ndMark .ic{width:16px;height:16px}
.ndCheck [data-open=true] .ndMark,.ndCheck [data-open=true] .ndWho2{color:var(--accent-text)}
.ndCheck [data-open=false] .ndMark{color:light-dark(#216036,#91e8a9)}
.ndWho2{display:flex;align-items:center;gap:6px;font-size:14px;text-align:right;justify-content:flex-end}
.ndSuggest{display:flex;align-items:center;gap:10px;flex-wrap:wrap;justify-content:space-between;padding:10px 12px;border-radius:10px;border:1px solid var(--line);background:var(--card)}
.ndSuggest button{min-height:44px}
.ndProfile{display:grid;gap:8px;padding-bottom:12px;border-bottom:1px solid var(--line)}
.ndProfile h4{margin:6px 0 0}
.ndRoles{list-style:none;margin:0;padding:0;display:grid;gap:6px}
.ndRole{display:grid;grid-template-columns:minmax(90px,auto) 1fr auto;gap:8px;align-items:center;padding:8px 10px;border-radius:10px;background:var(--card)}
.ndRole[data-set=false] .small{color:var(--accent-text)}
.ndRoleName{display:flex;align-items:center;gap:6px;font-weight:600}
.ndRole button{min-height:44px}
.ndEditor{grid-column:1/-1}
.ndItems{display:grid;gap:8px}
.ndItem{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr) 70px auto;gap:6px;align-items:center}
.ndItem :is(select,input){min-height:44px;font-size:16px;min-width:0}
.ndItem [hidden]{display:none}
.ndItem select:only-of-type{grid-column:span 1}
.ndBring{border:1px solid var(--line);border-radius:10px;padding:8px 12px;margin:0 0 8px;display:flex;flex-wrap:wrap;gap:6px 16px}
.ndBring legend{display:flex;gap:6px;align-items:center;font-weight:600}
.ndBring label{display:flex;gap:6px;align-items:center;min-height:40px}
.ndRoomGear{display:grid;gap:6px;margin:8px 0}
.ndRoomGear h4,.ndRoomGear p{margin:0}
.plneeds{display:inline-flex;align-items:center;gap:4px}
.plneeds[data-open=true]{color:var(--accent-text);font-weight:600}
@container (max-width:520px){.ndLine{grid-template-columns:auto minmax(0,1fr)}.ndState{grid-column:2;text-align:left;font-weight:600}}
@media (max-width:560px){.ndNights{grid-template-columns:minmax(0,1fr)}.ndItem{grid-template-columns:minmax(0,1fr) 64px auto}.ndItem [name=l]{grid-column:1/-1;order:3}.ndRole{grid-template-columns:1fr auto}.ndRole>.small{grid-column:1/-1;order:3}.ndEditor{order:4}}
`;
