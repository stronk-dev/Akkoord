// The kladblok of an evening (docs/UX.md §4kb, DESIGN §10.17; server pad.go):
// loose typed lines during a rehearsal, gig, jam or studio day, and on an
// evening that is not in the agenda. Not a song note, not the pen and not a
// kanttekening: a line has no song, no section and no status.
//
// Open in one tap from wherever you are: the Kladblok button in the header
// (during an evening, while Samen or Podium is on, or while it is open),
// in a phone's object header beside Samen, in the Podium bar, at the top of
// the Samen menu, under the account menu (outside an evening: a loose evening
// of today), under the object header's ⋯ only during an evening (S52: on a
// song or a set at home nobody starts a loose evening), and K on a keyboard. It slides over the
// lower half on a phone (the sheet stays visible above, a tap there folds it
// away) and stands as a narrow panel on the right from 701 px, the page
// shrinking beside it. Samen keeps following and Podium keeps its place.
//
// A line starts as Alleen ik; Band is one tap and the choice holds for the
// rest of the evening. Enter keeps the field open for the next line. A line
// is kept on the device first and sent from a small queue, so a cellar
// without signal loses nothing (nog niet verstuurd); the time is when it was
// typed. Afterwards the lines are at the evening (Agenda → Geweest → the
// evening, mountPad), searchable there; a line can be sent on, it never has to.
import { PHONE } from './widths.ts';
import { t, tn, dateFormatter } from './i18n.ts';
import { $, api, app, band, owner, full, load, store, removeStored, toast, actToast, copy, menu, modal, formDialog, esc, on, type CtxItem } from './core.ts';
import { sectionHeads } from '../song/entrycue.ts';
import { icon } from './icons.ts';
import { onLive, onLiveOpen } from './live.ts';
import { parseNight, sessionDay } from './mediapure.ts';
import { pickNight, headerShows, clientId, sendOutcome, type PadEvent } from './padnight.ts';
import { makeAppointment } from './sessies.ts';
import { eventName } from './firstday.ts';
import { afspraakPath } from './afspraakpure.ts';
import { isoLocal } from './quorum.ts';
import { bandSongs } from './played.ts';
import { changeWork } from './workqueue.ts';
import { loaded as playerLoaded } from './recplayer.ts';
import { setPadHooks, objectPad } from './objectpage.ts';

type Scope = 'me' | 'band';
interface Line {
  id: number; night: string; scope: Scope; body: string; at: number;
  author: string; member?: number; mine: boolean; edited?: boolean;
  /** Local only: still in this device's queue. */
  client?: string; queued?: boolean;
}
interface Pending { client: string; night: string; scope: Scope; body: string; at: number }
interface NightInfo extends PadEvent {}

const time = dateFormatter({ hour: '2-digit', minute: '2-digit' });
const dayFmt = dateFormatter({ weekday: 'short', day: 'numeric', month: 'short' });
const k = (name: string) => `akkoord.pad.${name}.${band()}.${owner()}`;
const phone = () => matchMedia(PHONE).matches;

let today: { day: string; events: PadEvent[] } | null = null;
let night: NightInfo | null = null, choices: PadEvent[] = [], running = false;
let lines: Line[] = [], loadedFor = '', selected = 0, editing = 0, isOpen = false, fetching = 0;
let flushing: Promise<void> | null = null, retryT = 0, retryMs = 0;

// ---------- the device's own state ----------
const queue = () => load<Pending[]>(k('queue'), []);
const saveQueue = (q: Pending[]) => q.length ? store(k('queue'), q) : (removeStored(k('queue')), true);
const scopeFor = (key: string): Scope => { const s = load<{ night: string; scope: Scope } | null>(k('scope'), null); return s?.night === key ? s.scope : 'me' };
const setScope = (key: string, scope: Scope) => store(k('scope'), { night: key, scope });
const drafts = () => load<Record<string, string>>(k('draft'), {});
const chosen = () => load<{ day: string; key: string } | null>(k('chosen'), null);

/** Lines still on this device for the signed-in person: the open band's queue and
 * those of their other bands (each band keeps its own, under that band's member). */
export function padUnsent(): number {
  if (!owner()) return 0;
  const keys = new Set([k('queue')]);
  for (const b of app.me?.bands ?? []) keys.add(`akkoord.pad.queue.${b.slug}.${b.id}.${b.member}`);
  let n = 0;
  for (const key of keys) n += load<Pending[]>(key, []).length;
  return n;
}

// ---------- which evening ----------
async function loadToday(force = false) {
  const day = sessionDay(new Date());
  if (!full() || !owner()) { today = null; return }
  if (!force && today?.day === day) return;
  const r = await api<{ day: string; events: PadEvent[] }>('GET', '/api/pad/today?day=' + day, undefined, true);
  if (r.ok) { today = { day, events: r.j.events }; store(k('today'), today) }
  else { const cached = load<typeof today>(k('today'), null); today = cached?.day === day ? cached : { day, events: [] } }
}
function resolve() {
  const now = new Date(), c = chosen();
  const p = pickNight(today?.events ?? [], now, c?.day === sessionDay(now) ? c.key : '');
  running = p.running; choices = p.choices;
  if (night?.key !== p.night.key) { night = p.night; lines = []; loadedFor = '' }
  else night = { ...night, ...p.night };
}

const samenOn = () => { const b = document.getElementById('samen'); return !!b && !b.hidden && ['lead', 'follow', 'paused'].includes(b.dataset.mode ?? '') };
const podiumOn = () => !($('stage')?.hidden ?? true);

/** Paint every entry: the header button, the phone object header, the Podium bar. */
function paint() {
  const show = !!app.me && full() && headerShows({ running, samen: samenOn(), podium: podiumOn(), open: isOpen });
  const b = document.getElementById('padBtn');
  if (b) { b.hidden = !show; b.setAttribute('aria-expanded', String(isOpen)) }
  const s = document.getElementById('stagePad');
  if (s) { s.hidden = !(app.me && full()); s.setAttribute('aria-expanded', String(isOpen)) }
  objectPad(show, isOpen);
}

// ---------- the panel ----------
function ensurePanel(): HTMLElement {
  let p = document.getElementById('pad');
  if (p) return p;
  p = document.createElement('aside');
  p.id = 'pad'; p.hidden = true;
  p.setAttribute('aria-labelledby', 'padTitle');
  p.innerHTML = `<div class="padH"><div class="padR1">${icon('pad')}<h2 id="padTitle">${esc(t('pad.title'))}</h2>
      <button type="button" class="padX" aria-label="${esc(t('pad.close'))}" data-tip="${esc(t('pad.closeTip'))}"></button></div>
    <div class="padEv"></div>
    <div class="padTog" role="group" aria-label="${esc(t('pad.whoReads'))}">
      <button type="button" data-scope="me" aria-pressed="true">${icon('lock')} ${esc(t('pad.me'))}</button>
      <button type="button" data-scope="band" aria-pressed="false">${icon('users')} ${esc(t('pad.band'))}</button></div></div>
    <div class="padOff" role="status" hidden>${icon('warn')} <span>${esc(t('pad.offline'))}</span></div>
    <ul class="padLines"></ul>
    <form class="padF" autocomplete="off"><input id="padIn" type="text" enterkeyhint="send" maxlength="2000" aria-label="${esc(t('pad.newLine'))}">
      <button class="pri" type="submit" aria-label="${esc(t('pad.saveLine'))}">${icon('check')}</button></form>
    <p class="padHint small"></p>`;
  document.body.append(p);
  const scrim = document.createElement('div');
  scrim.id = 'padScrim'; scrim.hidden = true;
  scrim.addEventListener('pointerdown', e => { e.preventDefault(); close() });
  document.body.append(scrim);
  p.querySelector('.padX')!.addEventListener('click', () => close());
  p.querySelector('.padTog')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-scope]');
    if (!b || !night) return;
    setScope(night.key, b.dataset.scope as Scope);
    drawHead(); focusInput();
  });
  p.querySelector('.padEv')!.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pad-switch],[data-pad-link]');
    if (!b) return;
    if (b.dataset.padSwitch !== undefined) switchNight(b);
    else linkLoose();
  });
  const input = p.querySelector<HTMLInputElement>('#padIn')!;
  input.addEventListener('input', () => { if (night) { const d = drafts(); if (input.value) d[night.key] = input.value; else delete d[night.key]; store(k('draft'), d) } });
  p.querySelector('form')!.addEventListener('submit', e => { e.preventDefault(); void add(input) });
  p.querySelector('.padLines')!.addEventListener('click', onLines);
  p.addEventListener('keydown', e => { if (e.key === 'Escape' && !editing) { e.stopPropagation(); close() } });
  // A swipe down on the phone's handle closes it.
  let y0 = 0;
  p.querySelector('.padH')!.addEventListener('touchstart', e => { y0 = (e as TouchEvent).touches[0].clientY }, { passive: true });
  p.querySelector('.padH')!.addEventListener('touchend', e => { if ((e as TouchEvent).changedTouches[0].clientY - y0 > 60 && phone()) close() });
  return p;
}

const nightLabel = (n: PadEvent) => {
  const when = dayFmt.format(new Date(n.day + 'T12:00'));
  if (!n.event) return `${t('pad.looseNight')} · ${when}`;
  return [eventName(n.kind ?? '') ?? n.kind, when, n.start, n.place].filter(Boolean).join(' · ');
};

function drawHead() {
  const p = ensurePanel();
  if (!night) return;
  const scope = scopeFor(night.key);
  p.querySelectorAll<HTMLButtonElement>('.padTog [data-scope]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.scope === scope)));
  const others = choices.filter(c => c.key !== night!.key);
  p.querySelector('.padEv')!.innerHTML = `<span class="padChip">${icon('calendar')} <span>${esc(nightLabel(night))}</span></span>`
    + (others.length ? `<button type="button" class="padChip" data-pad-switch aria-haspopup="menu">${icon('repeat')} ${esc(t('pad.switch'))}</button>` : '')
    + (!night.event && app.me?.band_status?.state !== 'readonly' ? `<button type="button" class="padChip" data-pad-link>${icon('calendar')} ${esc(t('pad.link'))}</button>` : '')
    + `<span class="padBand small">${esc(app.me?.workspace.name ?? '')}</span>`;
  const input = p.querySelector<HTMLInputElement>('#padIn')!;
  input.placeholder = t(scope === 'me' ? 'pad.placeholderMe' : 'pad.placeholderBand');
  p.querySelector('.padHint')!.textContent = `${t(scope === 'me' ? 'pad.hintMe' : 'pad.hintBand', { band: app.me?.workspace.name ?? '' })} ${t('pad.hintVoice')}`;
  p.querySelector<HTMLButtonElement>('.padX')!.innerHTML = icon(phone() ? 'down' : 'x');
}

function lineHtml(l: Line, actions: boolean, sel: boolean) {
  const who = l.scope === 'me' ? t('pad.onlyYou') : l.author;
  const mark = icon(l.scope === 'me' ? 'lock' : 'users');
  const acts = !sel || !actions ? '' : `<div class="padActs">${l.mine && !l.queued ? `<button type="button" class="sm" data-act="flip">${icon(l.scope === 'me' ? 'users' : 'lock')} ${esc(t(l.scope === 'me' ? 'pad.toBand' : 'pad.toMe'))}</button>
      <button type="button" class="sm" data-act="edit">${icon('pencil')} ${esc(t('pad.edit'))}</button>` : ''}
    ${l.queued ? '' : `<button type="button" class="sm" data-act="agenda">${icon('calendar')} ${esc(t('pad.toAgenda'))}</button>
    <button type="button" class="sm" data-act="werk">${icon('list')} ${esc(t('pad.toWork'))}</button>
    <button type="button" class="sm" data-act="overleg">${icon('send')} ${esc(t('pad.toOverleg'))}</button>`}
    ${l.mine && !l.queued ? `<button type="button" class="sm" data-act="del">${icon('x')} ${esc(t('pad.delete'))}</button>` : ''}</div>`;
  const text = editing === l.id
    ? `<form class="padEdit"><input value="${esc(l.body)}" maxlength="2000" aria-label="${esc(t('pad.edit'))}"><button class="sm pri">${esc(t('pad.save'))}</button><button type="button" class="sm" data-act="cancel">${esc(t('common.cancel'))}</button></form>`
    : `<button type="button" class="padT" aria-expanded="${sel}">${esc(l.body)} <span class="padW">· ${esc(who)}</span>${l.queued ? ` <span class="padQ">${esc(t('pad.unsent'))}</span>` : ''}</button>`;
  return `<li class="${l.scope === 'me' ? 'me' : 'bd'}" data-id="${l.id}"${l.client ? ` data-client="${esc(l.client)}"` : ''}><time class="padTm">${esc(time.format(new Date(l.at)))}</time>${mark}${text}${acts}</li>`;
}

function visibleLines(): Line[] {
  if (!night) return [];
  const q = queue().filter(x => x.night === night!.key)
    .map((x, i): Line => ({ id: -1 - i, night: x.night, scope: x.scope, body: x.body, at: x.at, author: app.me?.name ?? '', mine: true, client: x.client, queued: true }));
  return [...lines.filter(l => !q.some(x => x.client && x.client === l.client)), ...q].sort((a, b) => a.at - b.at || a.id - b.id);
}

function drawLines(scroll = true) {
  const p = ensurePanel(), ul = p.querySelector<HTMLElement>('.padLines')!;
  const all = visibleLines();
  ul.innerHTML = all.length ? all.map(l => lineHtml(l, true, selected === l.id)).join('') : `<li class="padEmpty">${esc(t('pad.empty'))}</li>`;
  p.querySelector<HTMLElement>('.padOff')!.hidden = navigator.onLine && !all.some(l => l.queued);
  if (scroll) ul.scrollTop = ul.scrollHeight;
  const edit = ul.querySelector<HTMLInputElement>('.padEdit input');
  if (edit) { edit.focus(); edit.select() }
}

async function fetchLines() {
  if (!night || !full()) return;
  const key = night.key, my = ++fetching, who = owner();
  const r = await api<{ night: PadEvent; lines: Line[] }>('GET', '/api/pad/night/' + key, undefined, true);
  if (my !== fetching || who !== owner() || night?.key !== key) return;
  if (r.ok) { lines = r.j.lines; loadedFor = key; night = { ...night, ...r.j.night, key } }
  if (isOpen) { drawHead(); drawLines() }
  drawPages();
}

function focusInput() {
  const i = document.querySelector<HTMLInputElement>('#padIn');
  if (i && !document.getElementById('pad')!.hidden) i.focus({ preventScroll: true });
}

/** Open the kladblok of the evening now (or keep it open and focus the field). */
export async function openPad() {
  // A locked Podium stays locked: nothing opens over it.
  if (!app.me || !full() || document.body.classList.contains('stage-locked')) return;
  const p = ensurePanel();
  isOpen = true;
  p.hidden = false;
  document.body.classList.add('padOpen');
  $('padScrim').hidden = !phone();
  paint();
  await loadToday();
  resolve();
  drawHead();
  const input = p.querySelector<HTMLInputElement>('#padIn')!;
  if (night && !input.value) input.value = drafts()[night.key] ?? '';
  drawLines();
  focusInput();
  if (loadedFor !== night?.key || navigator.onLine) void fetchLines();
  void flush();
}
export function close() {
  const p = document.getElementById('pad');
  if (!p || p.hidden) return;
  isOpen = false; selected = 0; editing = 0;
  p.hidden = true;
  $('padScrim').hidden = true;
  document.body.classList.remove('padOpen');
  paint();
  if (p.contains(document.activeElement)) (document.getElementById('padBtn') as HTMLElement | null)?.focus({ preventScroll: true });
}
export const togglePad = () => isOpen ? close() : void openPad();

function switchNight(anchor: HTMLElement) {
  const items: CtxItem[] = choices.map(c => ({ label: nightLabel(c), on: c.key === night?.key, run: () => {
    store(k('chosen'), { day: sessionDay(new Date()), key: c.key });
    resolve(); drawHead(); drawLines(); void fetchLines();
  } }));
  menu(anchor, items, t('pad.switch'), 'start');
}

function linkLoose() {
  if (!night || night.event) return;
  // The same dialog as a Losse opname: a date of this evening in the agenda.
  if (parseNight(night.key)) makeAppointment(night.key);
}

// ---------- writing ----------
async function add(input: HTMLInputElement) {
  const body = input.value.trim();
  if (!body || !night) { input.focus(); return }
  const item: Pending = { client: clientId(), night: night.key, scope: scopeFor(night.key), body, at: Date.now() };
  const q = queue(); q.push(item);
  if (!saveQueue(q)) { toast(t('pad.full'), 6000, 'shake'); return }
  input.value = '';
  const d = drafts(); delete d[night.key]; store(k('draft'), d);
  drawLines();
  input.focus({ preventScroll: true });
  void flush();
}

/** Send the queue in order. A line leaves the queue only when the server confirms it,
 * or refuses it for good (no longer a member, the evening gone): then the person is
 * told, with the line's text to copy. Anything else (no network, a server error,
 * signed out, a conflict) keeps it queued, and it is sent again: when the connection
 * or the live stream is back, after signing in, on the next line, or after a pause.
 * A second call while one runs waits for that one. */
export function flush(): Promise<void> {
  if (flushing) return flushing;
  if (!owner() || !full()) return Promise.resolve();
  clearTimeout(retryT);
  const who = owner();
  flushing = sendQueue().finally(() => {
    flushing = null;
    // A line typed while the last answer was on its way: send it now too.
    if (!retryMs && owner() === who && queue().length) void flush();
    if (isOpen) drawLines(false);
    drawPages();
  });
  return flushing;
}

async function sendQueue() {
  const who = owner();
  for (;;) {
    const q = queue();
    if (!q.length || who !== owner()) { retryMs = 0; return }
    const x = q[0];
    const r = await api<Line>('POST', '/api/pad/night/' + x.night, { scope: x.scope, body: x.body, at: x.at, client: x.client }, true);
    // Signed out or another member meanwhile: the line stays in its owner's queue.
    if (who !== owner()) return;
    const outcome = sendOutcome(r.status, r.j as { readonly?: boolean } | null);
    if (outcome === 'keep') {
      // Try again later; the online event, the live stream and a sign-in come sooner.
      retryMs = Math.min(retryMs ? retryMs * 2 : 15000, 300000);
      retryT = window.setTimeout(() => void flush(), retryMs);
      return;
    }
    retryMs = 0;
    saveQueue(queue().filter(y => y.client !== x.client));
    if (outcome === 'sent') {
      if (night?.key === r.j.night || night?.key === x.night) { lines = lines.filter(l => l.id !== r.j.id); lines.push({ ...r.j, client: x.client }) }
    } else refused(x.body);
  }
}

/** A line the server will never take: say so and keep its text at hand. */
function refused(body: string) {
  const short = body.length > 120 ? body.slice(0, 119) + '…' : body;
  actToast(t('pad.refusedLine', { text: short }), [{ label: t('pad.copyLine'), icon: 'copy', run: async () => {
    toast(t(await copy(body) ? 'pad.copied' : 'pad.copyFailed'), 4000);
  } }], 30000, 'shake');
}

function lineOf(id: number) { return visibleLines().find(l => l.id === id) }

function onLines(e: Event) {
  const target = e.target as HTMLElement, li = target.closest<HTMLElement>('li[data-id]');
  if (!li) return;
  const id = +li.dataset.id!;
  const act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
  if (!act) {
    if (target.closest('.padT')) { selected = selected === id ? 0 : id; drawLines(false) }
    return;
  }
  void lineAction(id, act, li);
}

async function lineAction(id: number, act: string, li: HTMLElement) {
  const l = lineOf(id) ?? pageLine(id);
  if (!l) return;
  if (act === 'cancel') { editing = 0; redraw(); return }
  if (act === 'edit') {
    editing = id; redraw();
    const form = document.querySelector<HTMLFormElement>(`li[data-id="${id}"] .padEdit`);
    form?.addEventListener('submit', async ev => {
      ev.preventDefault();
      const body = form.querySelector('input')!.value.trim();
      if (!body) return;
      const r = await api<Line>('PUT', '/api/pad/lines/' + id, { body });
      if (r.ok) replace(r.j); else toast(t('pad.failed'), 6000, 'shake');
      editing = 0; selected = 0; redraw();
    }, { once: true });
    form?.querySelector('input')?.addEventListener('keydown', ev => { if (ev.key === 'Escape') { ev.stopPropagation(); editing = 0; redraw() } });
    return;
  }
  if (act === 'flip') {
    const scope: Scope = l.scope === 'me' ? 'band' : 'me';
    const r = await api<Line>('PUT', '/api/pad/lines/' + id, { scope });
    if (!r.ok) { toast(t('pad.failed'), 6000, 'shake'); return }
    replace(r.j); selected = 0; redraw();
    toast(t(scope === 'band' ? 'pad.flippedBand' : 'pad.flippedMe'));
    return;
  }
  if (act === 'del') {
    const r = await api('DELETE', '/api/pad/lines/' + id);
    if (!r.ok) { toast(t('pad.failed'), 6000, 'shake'); return }
    lines = lines.filter(x => x.id !== id); dropPage(id); selected = 0; redraw();
    toast(t('pad.deleted'));
    return;
  }
  if (act === 'agenda') {
    const r = await api<{ event: number; day: string; none?: boolean }>('POST', `/api/pad/lines/${id}/agenda`, { today: isoLocal(new Date()) });
    if (r.ok) toast(`${t('pad.sentAgenda', { day: dayFmt.format(new Date(r.j.day + 'T12:00')) })} ${t('pad.stays')}`, 6000, 'nod');
    else toast(r.j?.none ? t('pad.noRehearsal') : t('pad.failed'), 6000, 'shake');
    selected = 0; redraw();
    return;
  }
  if (act === 'overleg') {
    const n = parseNight(l.night);
    const title = l.body.length > 100 ? l.body.slice(0, 99) + '…' : l.body;
    const r = await api<{ id: number }>('POST', '/api/convs', { kind: 'topic', title, text: l.body, ...(n?.event ? { event: n.event } : {}) });
    if (r.ok) toast(`${t('pad.sentOverleg')} ${t('pad.stays')}`, 6000, 'nod'); else toast(t('pad.failed'), 6000, 'shake');
    selected = 0; redraw();
    return;
  }
  if (act === 'werk') { selected = 0; redraw(); await toWork(l, li) }
}

/** Op mijn werklijst: a werklijst item is about a song, so pick the song; the line is its note. */
async function toWork(l: Line, _li: HTMLElement) {
  const songs = await bandSongs();
  const { dialog: d, show } = formDialog('ask');
  d.className = 'dlg'; d.setAttribute('aria-labelledby', 'padWorkT');
  d.innerHTML = `<form><h2 id="padWorkT">${icon('list')} ${esc(t('pad.toWork'))}</h2><p class="small">${esc(t('pad.workWhich'))}</p>
    <label class="dlgf">${esc(t('pad.workSong'))}<input list="padWorkSongs" name="song" required autocomplete="off"></label>
    <datalist id="padWorkSongs">${songs.map(s => `<option value="${esc(s.title)}"></option>`).join('')}</datalist>
    <label class="dlgf">${esc(t('pad.workSection'))}<input list="padWorkSecs" name="section" maxlength="60" autocomplete="off"></label>
    <datalist id="padWorkSecs"></datalist>
    <p class="small" role="alert"></p>
    <div class="dlga"><button type="button">${esc(t('common.cancel'))}</button><button class="pri">${esc(t('pad.toWork'))}</button></div></form>`;
  document.body.append(d);
  const surface = show({ onDismiss: () => d.remove() });
  const form = d.querySelector('form')!;
  form.querySelector<HTMLButtonElement>('[type=button]')!.onclick = () => { void surface.dismiss() };
  const songIn = form.querySelector<HTMLInputElement>('input[name=song]')!, secIn = form.querySelector<HTMLInputElement>('input[name=section]')!;
  const pick = () => { const name = songIn.value.trim().toLowerCase(); return name ? songs.find(s => s.title.toLowerCase() === name) ?? songs.find(s => s.title.toLowerCase().startsWith(name)) : undefined };
  // The section the line was about (A2 BC-8): the chosen song's own section names to pick from.
  let listed = 0;
  songIn.addEventListener('change', async () => {
    const song = pick();
    if (!song || song.id === listed) return;
    listed = song.id;
    const r = await api<{ body: string }>('GET', `/api/songs/${song.id}`, undefined, true);
    if (r.ok && listed === song.id) form.querySelector('#padWorkSecs')!.innerHTML = [...new Set(sectionHeads(r.j.body).map(h => h.name))].map(n => `<option value="${esc(n)}"></option>`).join('');
  });
  songIn.focus();
  form.onsubmit = async e => {
    e.preventDefault();
    const song = pick();
    if (!song) { form.querySelector('[role=alert]')!.textContent = t('pad.workNone'); return }
    const r = await changeWork([], 'POST', '', { song: song.id, section: secIn.value.trim().slice(0, 60), note: l.body.slice(0, 500) });
    if (d.open) d.close(); d.remove();
    if (r) toast(`${t('pad.sentWork', { song: song.title })} ${t('pad.stays')}`, 6000, 'nod');
  };
}

function replace(x: Line) {
  lines = lines.map(l => l.id === x.id ? { ...x, client: l.client } : l);
  pageReplace(x);
}
function redraw() { if (isOpen) drawLines(false); drawPages() }

// ---------- the evening's page: Band and Mijn kladblok, apart ----------
interface Page { el: HTMLElement; key: string; lines: Line[] }
const pages = new Set<Page>();
const pageLine = (id: number) => { for (const p of pages) { const l = p.lines.find(x => x.id === id); if (l) return l } };
const pageReplace = (x: Line) => { for (const p of pages) p.lines = p.lines.map(l => l.id === x.id ? x : l) };
const dropPage = (id: number) => { for (const p of pages) p.lines = p.lines.filter(l => l.id !== id) };

/** The kladblok block of an evening's page (afspraak Erna, a loose evening). */
export function mountPad(el: HTMLElement, key: string) {
  for (const p of pages) if (!p.el.isConnected || p.el === el) pages.delete(p);
  const page: Page = { el, key, lines: [] };
  pages.add(page);
  el.classList.add('padPage');
  el.innerHTML = `<h3>${icon('pad')} ${esc(t('pad.title'))}</h3><p class="small">${esc(t('common.loading'))}</p>`;
  void fillPage(page);
}
async function fillPage(page: Page) {
  const who = owner();
  const r = await api<{ night: PadEvent; lines: Line[] }>('GET', '/api/pad/night/' + page.key, undefined, true);
  if (!page.el.isConnected || who !== owner()) return;
  if (!r.ok) { page.el.innerHTML = `<h3>${icon('pad')} ${esc(t('pad.title'))}</h3><p class="small">${esc(t('pad.loadFailed'))}</p>`; return }
  page.lines = r.j.lines;
  drawPage(page);
}
function drawPage(page: Page) {
  const band = page.lines.filter(l => l.scope === 'band'), mine = page.lines.filter(l => l.scope === 'me');
  const list = (ls: Line[]) => ls.length ? `<ul class="padLines">${ls.map(l => lineHtml(l, true, selected === l.id)).join('')}</ul>` : `<p class="small padEmpty">${esc(t('pad.pageEmpty'))}</p>`;
  const tonight = page.key === night?.key || parseNight(page.key)?.day === sessionDay(new Date());
  page.el.innerHTML = `<h3>${icon('pad')} ${esc(t('pad.title'))}</h3>
    <div class="padCards">
      <section class="padCard" aria-labelledby="padBandH"><h4 id="padBandH">${icon('users')} ${esc(t('pad.bandPad'))}</h4><p class="small">${esc(tn('pad.bandSub', band.length))}</p>${list(band)}</section>
      <section class="padCard" aria-labelledby="padMineH"><h4 id="padMineH">${icon('lock')} ${esc(t('pad.myPad'))}</h4><p class="small">${esc(t('pad.mySub'))}</p>${list(mine)}</section>
    </div>
    <p class="small padNoTask">${esc(t('pad.noTask'))}</p>
    ${tonight ? `<button type="button" class="sm" data-pad-open>${icon('pad')} ${esc(t('pad.write'))}</button>` : ''}`;
  // The card itself takes no clicks (no cursor, hover or keyboard of its own, W51 walk): each
  // list of lines reads its own buttons, and Schrijven is a button of its own.
  page.el.querySelector('[data-pad-open]')?.addEventListener('click', () => void openPad());
  for (const ul of page.el.querySelectorAll<HTMLElement>('ul.padLines')) ul.addEventListener('click', e => {
    const target = e.target as HTMLElement, li = target.closest<HTMLElement>('li[data-id]');
    if (!li) return;
    const id = +li.dataset.id!, act = target.closest<HTMLElement>('[data-act]')?.dataset.act;
    if (!act) { if (target.closest('.padT')) { selected = selected === id ? 0 : id; drawPage(page) } return }
    void lineAction(id, act, li);
  });
  const edit = page.el.querySelector<HTMLInputElement>('.padEdit input');
  if (edit) { edit.focus(); edit.select() }
}
function drawPages() {
  for (const p of [...pages]) {
    if (!p.el.isConnected) { pages.delete(p); continue }
    if (night && p.key === night.key && loadedFor === night.key) { p.lines = lines.filter(l => !l.queued); drawPage(p) }
  }
}

// ---------- menu entries ----------
/** The ⋯ and account menu item: the evening now, or a loose evening of today. */
export function padMenuItem(): CtxItem | null {
  if (!app.me || !full()) return null;
  return { label: t('pad.title'), icon: 'pad', hint: running ? t('pad.menuRunning') : t('pad.menuLoose'), kbd: phone() ? undefined : 'K', run: () => void openPad() };
}
/** The first item of the Samen menu, for who leads and who follows. */
export function samenPadItem(): CtxItem | null {
  if (!app.me || !full()) return null;
  return { label: t('pad.tonight'), icon: 'pad', hint: t('pad.tonightHint'), run: () => void openPad() };
}

// ---------- start ----------
export function initKladblok() {
  const top = document.querySelector('body > header.top');
  if (top && !document.getElementById('padBtn')) {
    const b = document.createElement('button');
    b.id = 'padBtn'; b.type = 'button'; b.hidden = true;
    b.setAttribute('aria-keyshortcuts', 'K');
    b.setAttribute('aria-controls', 'pad');
    b.innerHTML = `${icon('pad')}<span>${esc(t('pad.title'))}</span>`;
    b.dataset.tip = t('pad.tip');
    b.addEventListener('click', togglePad);
    (document.getElementById('samenGroup') ?? top.lastElementChild)?.after(b);
  }
  const strip = document.getElementById('stageStrip');
  if (strip && !document.getElementById('stagePad')) {
    const b = document.createElement('button');
    b.id = 'stagePad'; b.type = 'button'; b.hidden = true;
    b.setAttribute('aria-controls', 'pad');
    b.setAttribute('aria-label', t('pad.title'));
    b.innerHTML = `${icon('pad')}<span>${esc(t('pad.title'))}</span>`;
    b.addEventListener('click', togglePad);
    document.getElementById('stageMore')?.before(b);
  }
  setPadHooks(togglePad, () => running ? padMenuItem() : null);
  document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
  const refresh = async (force = false) => {
    if (!app.me || !full()) { if (isOpen) close(); paint(); return }
    await loadToday(force); resolve(); paint();
    if (isOpen) { drawHead(); drawLines(false) }
  };
  on('me', () => { today = null; night = null; lines = []; loadedFor = ''; void refresh(true); void flush() });
  on('route', () => { if (isOpen && phone()) close(); paint() });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'planner') void refresh(true);
    if (e.topic === 'pad') {
      if (night && e.path === '/api/pad/night/' + night.key && (isOpen || pages.size)) void fetchLines();
      for (const p of pages) if (p.el.isConnected && e.path === '/api/pad/night/' + p.key && p.key !== night?.key) void fillPage(p);
    }
  });
  onLiveOpen(() => void flush());
  addEventListener('online', () => { void flush(); if (isOpen) drawLines(false) });
  addEventListener('offline', () => { if (isOpen) drawLines(false) });
  // The stage and Samen buttons come and go: the header follows them.
  const watch = new MutationObserver(() => paint());
  const stage = document.getElementById('stage'), samen = document.getElementById('samen');
  if (stage) watch.observe(stage, { attributes: true, attributeFilter: ['hidden'] });
  if (samen) watch.observe(samen, { attributes: true, attributeFilter: ['hidden', 'data-mode'] });
  setInterval(() => { if (!document.hidden) void refresh() }, 60000);
  addEventListener('visibilitychange', () => { if (!document.hidden) void refresh() });
  addEventListener('resize', () => { if (isOpen) { $('padScrim').hidden = !phone(); drawHead() } });
  // The phone keyboard: keep the field above it.
  window.visualViewport?.addEventListener('resize', () => {
    const v = window.visualViewport!;
    document.documentElement.style.setProperty('--pad-kb', Math.max(0, innerHeight - v.height - v.offsetTop) + 'px');
  });
  addEventListener('keydown', e => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || (e.key !== 'k' && e.key !== 'K')) return;
    const el = e.target as HTMLElement;
    if (el.closest('input,textarea,select,[contenteditable=""],[contenteditable=true],dialog,#vRec,[role=listbox],[role=menu]')) return;
    // K is the player's pause wherever something plays (J K L), and the shuttle in Opnames:
    // the pad stays in the menu then.
    if (playerLoaded() || document.getElementById('vRec')?.classList.contains('active')) return;
    if (!app.me || !full()) return;
    e.preventDefault();
    void openPad();
  });
  void refresh(true);
}

/** Before signing out: lines not yet sent stay only on this device. */
export async function padBeforeSignOut(): Promise<boolean> {
  // A last try to send them, but a bad connection must not hold the button.
  await Promise.race([flush(), new Promise(r => setTimeout(r, 3000))]);
  const n = padUnsent();
  if (!n) return true;
  const ok = await modal({ title: t('pad.unsentTitle'), icon: 'warn', note: esc(tn('pad.unsentNote', n)), ok: t('pad.signOutAnyway'), cancel: t('common.cancel') });
  return ok === true;
}

/** The evening's path, for a link from elsewhere (Afronden). */
export const padHref = (key: string) => { const n = parseNight(key); return n?.event ? afspraakPath(n.event, 'erna') + '#kladblok' : '/opnames/sessie/' + key + '#kladblok' };

const CSS = `
#padBtn{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:4px 12px;border-radius:999px;border:1.5px solid currentColor;background:none;color:inherit;font-weight:600;flex:none;margin-right:6px}
#padBtn[hidden]{display:none}
#padBtn[aria-expanded=true]{background:#f4ece4;color:#141210}
#padBtn .ic{width:18px;height:18px}
/* A narrow phone with the admin lock has no room for an eighth square in the top bar: there Kladblok
   stays in the account menu and the object header. */
@media(max-width:420px){.top:has(#admBtn:not([hidden])) #padBtn{display:none}}
@media(max-width:700px){#padBtn span{display:none}#padBtn{min-width:44px;min-height:44px;justify-content:center;padding:0;border:0;margin-right:0}}
@media (pointer:coarse){#padBtn{min-width:44px;min-height:44px}} /* COH-12: the same targets for a finger at any width */
#pad{position:fixed;z-index:56;background:var(--card);color:var(--ink);display:flex;flex-direction:column;box-shadow:0 -12px 30px -16px #0008}
#pad[hidden]{display:none}
#padScrim{position:fixed;inset:0;z-index:55;background:transparent}
#padScrim[hidden]{display:none}
@media(max-width:700px){
  #pad{left:0;right:0;bottom:var(--pad-kb,0px);height:min(58dvh,calc(100dvh - var(--pad-kb,0px) - 60px));border-top:1px solid var(--line);border-radius:16px 16px 0 0;padding-bottom:var(--safe-b,0px)}
}
@media(min-width:701px){
  #pad{top:0;right:0;bottom:0;width:400px;border-left:1px solid var(--line);box-shadow:-12px 0 30px -20px #0006}
  body.padOpen{padding-right:400px}
  body.padOpen #stage{right:400px}
  /* Podium's bar keeps its whole width under the panel: its buttons need the room. */
  body.padOpen:has(#stage:not([hidden])) #pad{bottom:calc(var(--safe-end,0px) + 60px);border-bottom:1px solid var(--line)}
}
#pad .padH{padding:10px 14px 8px;border-bottom:1px solid var(--line)}
#pad .padR1{display:flex;align-items:center;gap:8px}
#pad .padR1 h2{font-size:17px;margin:0;flex:1}
#pad .padX{border:0;background:none;min-width:44px;min-height:44px;padding:0;display:inline-flex;align-items:center;justify-content:center;color:inherit}
#pad .padEv{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:4px;font-size:13px;color:var(--mut)}
#pad .padChip{display:inline-flex;align-items:center;gap:5px;border:1.5px solid var(--line);border-radius:999px;padding:3px 10px;font-size:13px;font-weight:600;background:var(--bg);color:var(--ink);min-height:32px}
#pad .padChip .ic{width:15px;height:15px}
#pad .padTog{display:grid;grid-template-columns:1fr 1fr;border:1.5px solid var(--line);border-radius:12px;overflow:hidden;margin-top:8px}
#pad .padTog button{border:0;border-radius:0;background:var(--bg);color:var(--ink);padding:8px;font-weight:700;font-size:14px;display:flex;gap:6px;justify-content:center;align-items:center;min-height:44px}
#pad .padTog button[aria-pressed=true]{background:var(--ink);color:var(--bg)}
#pad .padOff{display:flex;gap:8px;align-items:center;padding:6px 14px;background:var(--bg);color:var(--mut);font-size:13px}
#pad .padOff[hidden]{display:none}
#pad .padLines{flex:1;overflow:auto;overscroll-behavior:contain}
.padLines{list-style:none;margin:0;padding:6px 14px}
.padLines li{display:flex;flex-wrap:wrap;gap:8px;align-items:flex-start;padding:2px 0;border-bottom:1px dashed var(--line);font-size:15px}
.padLines li>.ic{width:14px;height:14px;margin-top:9px;flex:none}
.padLines li.me>.ic{color:var(--sup,#1f45c7)}.padLines li.bd>.ic{color:var(--accent-text)}
.padLines .padTm{font-size:12px;color:var(--mut);width:40px;flex:none;padding-top:7px;font-variant-numeric:tabular-nums}
.padLines .padT{all:unset;flex:1;min-width:0;min-height:32px;padding:5px 0;box-sizing:border-box;cursor:pointer;overflow-wrap:anywhere;white-space:pre-wrap}
.padLines .padT:hover{text-decoration:underline;text-decoration-color:var(--mut);text-underline-offset:3px}
.padLines .padT:focus-visible{outline:2px solid var(--sup,#1f45c7);outline-offset:2px}
.padLines .padW{font-size:12px;color:var(--mut);font-weight:600}
.padLines .padQ{font-size:11px;color:var(--accent-text);font-weight:700}
.padLines .padEmpty,.padEmpty{color:var(--mut);font-size:14px;border:0}
.padActs{display:flex;flex-wrap:wrap;gap:6px;padding:2px 0 2px 62px;width:100%}.padActs button{min-height:40px}
.padEdit{display:flex;gap:6px;flex:1;min-width:0}.padEdit input{flex:1;min-width:0;font-size:16px}
#pad .padF{display:flex;gap:8px;padding:10px 14px 4px;border-top:1px solid var(--line)}
#pad .padF input{flex:1;min-width:0;font-size:16px;border:1.5px solid var(--ink);border-radius:12px;padding:9px 12px;background:var(--bg);color:var(--ink);min-height:44px}
#pad .padF button{min-height:44px;min-width:48px}
#pad .padHint{margin:0;padding:2px 14px 10px;color:var(--mut)}
#pad .padBand{margin-left:auto}
.padPage .padCards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr));gap:14px}
.padPage .padCard{background:var(--card);border-radius:12px;padding:12px 4px 8px}
.padPage .padCard h4{margin:0 10px;display:flex;gap:8px;align-items:center;font-size:16px}
.padPage .padCard>p{margin:2px 10px 4px}
.padPage .padLines{padding:4px 10px}
.padPage .padNoTask{color:var(--mut)}
#stageNav #stagePad[hidden]{display:none}
/* The narrow Podium strip is a grid of five; with Kladblok it is six, so Sluiten keeps its place in the row. */
/* Six slots are narrower: the labels step down a little so Notizblock or Bloc-notes stays whole (S44). */
@media(max-width:1279px){#stageStrip:has(#stagePad:not([hidden])){grid-template-columns:repeat(6,minmax(0,1fr))}#stageNav #stageStrip:has(#stagePad:not([hidden]))>button{font-size:clamp(10px,2.9vw,12px)}}
`;
