// Timed comments on a recording, SoundCloud style: click a moment in the lane
// under the waveform (or press C at the playhead) and write something; the
// comments sit as avatars along the waveform and as a list by time. Replies,
// edit and delete your own. Other members see them live (topic recordings).

import { esc, api, app, toast } from './core.ts';
import { icon } from './icons.ts';
import { avatar } from './avatar.ts';

export interface Cm { id: number; parent?: number; at: number; body: string; deleted?: boolean; member: number; name: string; created_at: number; updated_at: number }
interface Host { recId(): number; seek(t: number): void; now(): number; clock(t: number): string; redraw(): void }

let host: Host;
let list: Cm[] = [];
let forRec = 0;
let composer: { at: number; parent?: number; edit?: number } | null = null;
let focus = 0;

export const comments = () => list;
export function initComments(h: Host) { host = h }

/** Load the comments of a recording (again). */
export async function loadComments(id: number) {
  if (forRec !== id) { list = []; composer = null; focus = 0 }
  forRec = id;
  const r = await api<Cm[]>('GET', `/api/recordings/${id}/comments`, undefined, true);
  if (r.ok && forRec === id) list = r.j;
}

const top = () => list.filter(c => !c.parent);
const replies = (id: number) => list.filter(c => c.parent === id);
const who = (c: Cm) => ({ id: c.member, name: c.name || 'Oud lid' });

/** Avatars along the waveform, for the visible window [a, b]. */
export function laneHtml(a: number, b: number): string {
  const w = b - a || 1;
  return top().filter(c => c.at >= a && c.at <= b).map(c => {
    const n = replies(c.id).length;
    return `<button class="rcm${focus === c.id ? ' on' : ''}" style="left:${((c.at - a) / w) * 100}%" data-cm="${c.id}" aria-label="Opmerking van ${esc(c.name)} bij ${host.clock(c.at)}" data-tip="${esc(c.name)} bij ${host.clock(c.at)}: ${esc(c.deleted ? '(verwijderd)' : c.body.slice(0, 80))}${n ? ` · ${n} ${n === 1 ? 'reactie' : 'reacties'}` : ''}">${avatar(who(c), 20)}</button>`;
  }).join('');
}

function formHtml(at: number, value = '', label = 'Plaatsen', kind = 'new') {
  return `<form class="rcf" data-cf="${kind}">
    ${kind === 'new' ? `<span class="small">Opmerking bij <b class="rtime">${host.clock(at)}</b></span>` : ''}
    <textarea maxlength="2000" rows="2" placeholder="${kind === 'reply' ? 'Reageer…' : 'Wat valt je op? Bijvoorbeeld: hier gaat de overgang mis.'}" aria-label="Opmerking">${esc(value)}</textarea>
    <span class="row"><button class="pri sm" type="submit">${label}</button><button class="sm" type="button" data-a="cmcancel">Annuleren</button></span></form>`;
}

function itemHtml(c: Cm, reply = false): string {
  const mine = c.member === app.me?.id && !c.deleted, editing = composer?.edit === c.id;
  const edited = c.updated_at > c.created_at + 5 ? ' <span class="small">(bewerkt)</span>' : '';
  return `<li data-cmi="${c.id}" class="${reply ? 'rr' : ''}${focus === c.id ? ' on' : ''}">
    ${avatar(who(c), reply ? 22 : 28)}
    <div class="rcb">
      <div class="rch"><b>${esc(c.name || 'Oud lid')}</b>${reply ? '' : ` <button class="lnk rtime" data-a="cmseek" data-t="${c.at}" data-tip="Hierheen spoelen">${host.clock(c.at)}</button>`}${edited}</div>
      ${editing ? formHtml(c.at, c.body, 'Bewaren', 'edit') : c.deleted ? '<p class="small"><i>Verwijderde opmerking</i></p>' : `<p>${esc(c.body).replace(/\n/g, '<br>')}</p>`}
      ${editing ? '' : `<span class="rca">${!reply && !c.deleted ? `<button class="lnk" data-a="cmreply">Reageren</button>` : ''}${mine ? `<button class="lnk" data-a="cmedit">Bewerken</button><button class="lnk" data-a="cmdel">Verwijderen</button>` : ''}</span>`}
      ${!reply ? `<ul class="rcr">${replies(c.id).map(r => itemHtml(r, true)).join('')}${composer?.parent === c.id ? `<li class="rr">${formHtml(c.at, '', 'Reageren', 'reply')}</li>` : ''}</ul>` : ''}
    </div></li>`;
}

/** The comments section under the chapters. */
export function listHtml(): string {
  const t = top();
  return `<h3>${icon('chat')} Opmerkingen <span class="small">${t.length || ''}</span></h3>
    ${composer && !composer.parent && !composer.edit ? formHtml(composer.at) : `<button class="sm" data-a="cmnew" data-tip="Een opmerking bij de afspeelpositie (toets C). Of klik in de strook onder de golfvorm.">${icon('chat')} Opmerking hier</button>`}
    <ul class="rcms">${t.map(c => itemHtml(c)).join('') || '<li class="small pad">Nog geen opmerkingen. Klik in de strook onder de golfvorm of druk op C.</li>'}</ul>`;
}

function redrawList() {
  const el = document.getElementById('rCms');
  if (el) el.innerHTML = listHtml();
  host.redraw();
  const ta = document.querySelector<HTMLTextAreaElement>('#rCms .rcf textarea');
  if (ta && composer) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length) }
}

/** Start a new comment at t. */
export function compose(t: number) {
  composer = { at: Math.max(0, Math.round(t * 10) / 10) };
  redrawList();
  document.getElementById('rCms')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Jump to a comment and highlight it. */
export function show(id: number) {
  const c = list.find(x => x.id === id);
  if (!c) return;
  focus = id;
  host.seek(c.at);
  redrawList();
  document.querySelector(`#rCms [data-cmi="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Clicks in the main pane; true when it was a comment action. */
export async function commentAction(b: HTMLElement): Promise<boolean> {
  const a = b.dataset.a, li = b.closest<HTMLElement>('[data-cmi]'), id = li ? +li.dataset.cmi! : 0;
  if (b.dataset.cm) { show(+b.dataset.cm); return true }
  switch (a) {
    case 'cmnew': compose(host.now()); return true;
    case 'cmcancel': composer = null; redrawList(); return true;
    case 'cmseek': focus = id; host.seek(+b.dataset.t!); redrawList(); return true;
    case 'cmreply': composer = { at: list.find(c => c.id === id)?.at ?? 0, parent: id }; redrawList(); return true;
    case 'cmedit': composer = { at: 0, edit: id }; redrawList(); return true;
    case 'cmdel': {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = 'Echt verwijderen?'; setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = 'Verwijderen' } }, 4000); return true }
      const r = await api('DELETE', `/api/recordings/${forRec}/comments/${id}`);
      if (!r.ok) { toast('Verwijderen lukte niet.'); return true }
      await loadComments(forRec); redrawList(); return true;
    }
  }
  return false;
}

/** Form submits in the main pane; true when it was a comment form. */
export async function commentSubmit(f: HTMLFormElement): Promise<boolean> {
  const kind = f.dataset.cf;
  if (!kind || !composer) return !!kind;
  const body = f.querySelector('textarea')!.value.trim();
  if (!body) return true;
  const btn = f.querySelector<HTMLButtonElement>('[type=submit]')!;
  btn.disabled = true;
  const c = composer;
  const r = c.edit
    ? await api<Cm>('PUT', `/api/recordings/${forRec}/comments/${c.edit}`, { body })
    : await api<Cm>('POST', `/api/recordings/${forRec}/comments`, { at: c.at, body, ...(c.parent ? { parent: c.parent } : {}) });
  if (!r.ok) { btn.disabled = false; toast(r.status === 0 ? 'Geen verbinding: je opmerking staat er nog, probeer het zo opnieuw.' : 'Plaatsen lukte niet.', 6000, 'shake'); return true }
  composer = null;
  if (!c.edit && !c.parent) focus = r.j.id;
  await loadComments(forRec);
  redrawList();
  return true;
}

/** Someone else changed comments of this recording. Keeps an open composer. */
export async function commentsChanged(id: number) {
  if (id !== forRec) return;
  await loadComments(id);
  const typing = document.activeElement?.closest('#rCms .rcf');
  if (!typing) redrawList(); else host.redraw();
}

export const COMMENT_CSS = `
.rcl{position:relative;height:28px;margin:2px 0 4px;max-width:1400px;border-radius:8px;background:color-mix(in srgb,var(--card) 60%,transparent);cursor:copy}
.rcl .rcm{position:absolute;top:2px;transform:translateX(-50%);min-height:0;height:24px;width:24px;padding:0;border:0;background:none;border-radius:50%;display:grid;place-items:center;cursor:pointer}
.rcl .rcm:hover,.rcl .rcm.on{z-index:2;outline:2px solid var(--acc);outline-offset:0}
.rcms,.rcr{list-style:none;padding:0;margin:6px 0;display:grid;gap:8px;max-width:820px}
.rcr{margin:4px 0 0;gap:6px}
.rcms>li,.rcr>li{display:flex;gap:8px;align-items:flex-start}
.rcms>li.on>.rcb{box-shadow:inset 3px 0 0 var(--acc);padding-left:8px}
.rcb{flex:1;display:grid;gap:2px}.rcb p{margin:0;overflow-wrap:anywhere}
.rch{display:flex;gap:8px;align-items:baseline}
.rca{display:flex;gap:10px}.lnk{border:0;background:none;padding:0;min-height:0;color:var(--sup);font-size:13px;cursor:pointer}
.rcf{display:grid;gap:6px;max-width:820px}.rcf textarea{width:100%;min-height:54px;resize:vertical;border:1px solid var(--line);border-radius:9px;padding:6px 8px;background:var(--bg)}`;
