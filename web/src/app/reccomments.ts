import { t as uiText, uiAttribute } from './i18n.ts';
// The discussion of a recording, SoundCloud style: one conversation (the
// generic model, conv.ts / /api/convs) anchored to the recording. Messages
// with a time sit as avatars in the lane under the waveform (click a moment
// or press C at the playhead); messages without one are the general
// discussion, in the same list ("alleen op tijd" hides them). Replies, edit
// and delete your own. Who sees it follows the recording (RecordingVisible on
// the server). Other members see changes live (topic "talk").

import { esc, api, app, owner, toast } from './core.ts';
import { icon } from './icons.ts';
import { avatar } from './avatar.ts';
import { onLive } from './live.ts';
import { renderBody } from './convtext.ts';
import { convCss } from './convcss.ts';
import { mentionAuto, mentionWrap, type MentionPerson } from './mentionfield.ts';
import { replaceCodes } from './emoji.ts';
import type { Msg } from './conv.ts';
import { verb, byPointer } from './touch.ts';
import { keepDraft, takeDraft, dropDraft } from './drafts.ts';

export interface Cm { id: number; parent?: number; at?: number; body: string; deleted?: boolean; member: number; name: string; created_at: number; edited?: boolean }
interface Host { recId(): number; seek(t: number): void; now(): number; clock(t: number): string; redraw(): void }

let host: Host;
let list: Cm[] = [];
let through = 0, request = 0;
let forRec = 0;
let conv = 0; // the recording's conversation, 0 until someone writes
let timedOnly = false;
// lane: a new comment opened from the strip (or C) shows its field right under
// the strip, where the member is (#rCf); one opened from the list stays in the list.
let composer: { at?: number; parent?: number; edit?: number; draft?: string; posting?: boolean; lane?: boolean } | null = null;
const FIELD = ':is(#rCms,#rCf) .rcf textarea';
let focus = 0;
let player: { path: string; recording: number; refresh(): void } | undefined;
// Who a comment may tag: the people of the recording's conversation (whom the
// server tells), or the band before anyone wrote. Also renders posted mentions.
let people: MentionPerson[] = [];
let peopleFor = '';
async function recPeople(): Promise<MentionPerson[]> {
  const key = `${forRec}:${conv}`;
  if (peopleFor === key) return people;
  const r = await api<MentionPerson[]>('GET', conv ? `/api/convs/${conv}/people` : '/api/members', undefined, true);
  if (`${forRec}:${conv}` !== key) return people;
  people = r.ok && Array.isArray(r.j) ? r.j.map(p => ({ id: p.id, name: p.name, band: p.band, avatar: p.avatar })) : [];
  peopleFor = key;
  return people;
}

export const comments = () => list;
export function initComments(h: Host) {
  host = h;
  convCss(); // posted bodies use the conversation's styles (mentions, code, links)
  mentionAuto(FIELD, ta => ({ people: recPeople, me: () => app.me?.id ?? 0, edit: ta.closest<HTMLElement>('form')?.dataset.cf === 'edit' }));
  document.addEventListener('input', e => {
    const t = e.target;
    if (composer && t instanceof HTMLTextAreaElement && t.matches(FIELD)) { composer.draft = t.value; keepTake(forRec, composer) }
  });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'talk' && conv && e.path === `/api/convs/${conv}`) commentsChanged(forRec);
    if (player && e.path && (e.path === player.path || e.path === `/api/recordings/${player.recording}/conv` || e.path === `/api/recordings/${player.recording}/share`)) player.refresh();
  });
}

// The open composer's text stays on this device under this band and member's key
// (W54, drafts.ts): a band switch or a reload brings it back on this take, with
// where it was (a moment, a reply, an edit). One composer per take.
function keepTake(rec: number, c: NonNullable<typeof composer>) {
  if (rec > 0) keepDraft('take', rec, c.draft ?? '', { ...(c.at != null ? { at: c.at } : {}), ...(c.parent ? { parent: c.parent } : {}), ...(c.edit ? { edit: c.edit } : {}), ...(c.lane ? { lane: true } : {}) });
}
function takenBack(rec: number): typeof composer {
  const d = takeDraft('take', rec), m = d?.m ?? {};
  if (!d?.v.trim()) return null;
  const n = (k: string) => typeof m[k] === 'number' ? m[k] as number : undefined;
  return { draft: d.v, at: n('at'), parent: n('parent'), edit: n('edit'), lane: m.lane === true };
}

const toCm = (m: Msg): Cm => ({ id: m.id, parent: m.parent, at: m.at, body: m.body, deleted: m.deleted, member: m.author, name: m.author_name, created_at: m.created_at, edited: !!m.edited_at });

/** Read-only time index for the full player. The recording page may be
 * editing a comment on a different recording, so leave its state alone. */
export function watchTimedComments(id: number, ready: (rows: { t: number; label: string }[]) => void) {
  let serial = 0;
  const watch = { path: '', recording: id, refresh };
  async function refresh() {
    if (document.hidden) return;
    const stamp = ++serial;
    const c = await api<{ id: number }[]>('GET', `/api/convs?recording=${id}`, undefined, true);
    if (stamp !== serial) return;
    if (!c.ok || !c.j.length) { watch.path = ''; ready([]); return }
    watch.path = `/api/convs/${c.j[0].id}`;
    const r = await api<{ messages: Msg[] }>('GET', watch.path + '/messages?all=1', undefined, true);
    if (stamp === serial) ready(r.ok ? r.j.messages.filter(m => !m.deleted && m.at != null).map(m => ({ t: m.at!, label: `${m.author_name} · ${m.body}` })) : []);
  }
  player = watch;
  document.addEventListener('visibilitychange', refresh);
  void refresh();
  return () => {
    ++serial;
    if (player === watch) player = undefined;
    document.removeEventListener('visibilitychange', refresh);
  };
}

/** Load the discussion of a recording (again). */
export async function loadComments(id: number) {
  const ticket = ++request;
  if (forRec !== id) { through = 0; list = []; composer = takenBack(id); focus = 0; conv = 0; timedOnly = false }
  forRec = id;
  if (!conv) {
    const c = await api<{ id: number }[]>('GET', `/api/convs?recording=${id}`, undefined, true);
    if (forRec !== id || ticket !== request) return;
    conv = c.ok && c.j.length ? c.j[0].id : 0;
  }
  await recPeople();
  if (forRec !== id || ticket !== request) return;
  if (!conv) { list = []; return }
  // The initial waveform needs the entire time index. Thereafter merge
  // edits and tombstones, overlapping one millisecond at the boundary.
  const query = through ? 'changed=' + (through - 1) : 'all=1';
  const r = await api<{ messages: Msg[] }>('GET', `/api/convs/${conv}/messages?${query}`, undefined, true);
  if (ticket !== request || forRec !== id) return;
  if (!r.ok) {
    if ([401,403,404].includes(r.status)) { list = []; conv = through = 0; composer = null }
    return;
  }
  const byId = new Map(list.map(c => [c.id, c]));
  for (const m of r.j.messages) {
    through = Math.max(through, m.updated_at);
    byId.set(m.id, toCm(m));
  }
  // Replies read in posting order; top-level comments sit in time order (byTime).
  const rows = [...byId.values()].sort((a,b) => a.id - b.id);
  const parents = new Set(rows.filter(c => !c.deleted).map(c => c.parent));
  list = rows.filter(c => !c.deleted || parents.has(c.id));
}

// Time order, so a new comment sits at its moment; general remarks after the timed ones.
const byTime = (a: Cm, b: Cm) => (a.at ?? Infinity) - (b.at ?? Infinity) || a.id - b.id;
const top = () => list.filter(c => !c.parent && (!timedOnly || c.at != null)).sort(byTime);
const replies = (id: number) => list.filter(c => c.parent === id);
const who = (c: Cm) => ({ id: c.member, name: c.name || 'Oud lid' });

/** Avatars along the waveform, for the visible window [a, b]. */
export function laneHtml(a: number, b: number): string {
  const w = b - a || 1;
  return top().filter(c => c.at != null && c.at >= a && c.at <= b).map(c => {
    const at = c.at!;
    const n = replies(c.id).length;
    return `<button class="rcm${focus === c.id ? ' on' : ''}" style="left:${((at - a) / w) * 100}%" data-cm="${c.id}" aria-label="${uiAttribute('uiOpnames.opmerkingVan')} ${esc(c.name)} ${uiText('uiLiedjes.bij')} ${host.clock(at)}" data-tip="${esc(c.name)} ${uiText('uiLiedjes.bij')} ${host.clock(at)}: ${esc(c.deleted ? '(verwijderd)' : c.body.slice(0, 80))}${n ? ` · ${n} ${n === 1 ? 'reactie' : 'reacties'}` : ''}">${avatar(who(c), 20)}</button>`;
  }).join('');
}

function formHtml(at: number | undefined, value = '', label = uiText('firstchannel.post'), kind = 'new') {
  return `<form class="rcf" data-cf="${kind}">
    ${kind === 'new' ? `<span class="small">${at != null ? `${uiText('uiOpnames.opmerkingBij')} <b class="rtime">${host.clock(at)}</b>` : uiText('uiOpnames.opmerkingOverDeHeleOpname')}</span>` : ''}
    ${mentionWrap(`<textarea maxlength="2000" rows="2" placeholder="${kind === 'reply' ? 'Reageer…' : uiText('uiOpnames.watValtJeOpBijvoorbeeld')}" aria-label="${uiAttribute('uiOpnames.opmerking')}">${esc(composer?.draft ?? value)}</textarea>`)}
    <span class="row"><button class="pri sm" type="submit" ${composer?.posting ? 'disabled' : ''}>${label}</button><button class="sm" type="button" data-a="cmcancel">${uiText('firstsub.cancel')}</button></span></form>`;
}

function itemHtml(c: Cm, reply = false): string {
  const mine = c.member === app.me?.id && !c.deleted, editing = composer?.edit === c.id;
  const edited = c.edited ? ' <span class="small">(bewerkt)</span>' : '';
  return `<li data-cmi="${c.id}" class="${reply ? 'rr' : ''}${focus === c.id ? ' on' : ''}">
    ${avatar(who(c), reply ? 22 : 28)}
    <div class="rcb">
      <div class="rch"><b>${esc(c.name || 'Oud lid')}</b>${reply || c.at == null ? '' : ` <button class="lnk rtime" data-a="cmseek" data-t="${c.at}" data-tip="${uiAttribute('uiOpnames.hierheenSpoelen')}">${host.clock(c.at)}</button>`}${edited}</div>
      ${editing ? formHtml(c.at, c.body, uiText('firstcard.save'), 'edit') : c.deleted ? `<p class="small"><i>${uiText('uiOpnames.verwijderdeOpmerking')}</i></p>` : `<div class="cvbody">${renderBody(c.body, people, app.me?.id ?? 0, replaceCodes)}</div>`}
      ${editing ? '' : `<span class="rca">${!reply && !c.deleted ? `<button class="lnk" data-a="cmreply">${uiText('uiOpnames.reageren')}</button>` : ''}${mine ? `<button class="lnk" data-a="cmedit">${uiText('firstchannel.edit')}</button><button class="lnk" data-a="cmdel">${uiText('firstday.delete')}</button>` : ''}</span>`}
      ${!reply ? `<ul class="rcr">${replies(c.id).map(r => itemHtml(r, true)).join('')}${composer?.parent === c.id ? `<li class="rr">${formHtml(c.at, '', 'Reageren', 'reply')}</li>` : ''}</ul>` : ''}
    </div></li>`;
}

/** The comments section under the chapters. */
export function listHtml(): string {
  // The filter only means something with both kinds; otherwise it switches itself off.
  const general = list.some(c => !c.parent && c.at == null), timed = list.some(c => !c.parent && c.at != null);
  if (!general || !timed) timedOnly = false;
  const t = top();
  return `<h3>${icon('chat')} ${uiText('uiOpnames.opmerkingen')} <span class="small">${t.length || ''}</span></h3>
    ${composer && !composer.parent && !composer.edit && !composer.lane ? formHtml(composer.at) : `<span class="row"><button class="sm" data-a="cmnew" data-tip="${uiAttribute('uiOpnames.eenOpmerkingBijDeAfspeelpositie')} ${verb('clickLow')} in de strook onder de golfvorm.">${icon('chat')} ${uiText('uiOpnames.opmerkingHier')}</button>
      <button class="sm" data-a="cmgeneral" data-tip="${uiAttribute('uiOpnames.eenOpmerkingOverDeHele')}">${uiText('uiOpnames.algemeneOpmerking')}</button>
      ${general && timed ? `<button class="sm${timedOnly ? ' on' : ''}" data-a="cmtimed" aria-pressed="${timedOnly}">${uiText('uiOpnames.alleenOpTijd')}</button>` : ''}</span>`}
    <ul class="rcms">${t.map(c => itemHtml(c)).join('') || `<li class="small pad">${uiText('uiOpnames.nogGeenOpmerkingen')} ${byPointer(uiText('uiOpnames.klikInDeStrookOnder'), uiText('uiOpnames.tikInDeStrookOnder'))}</li>`}</ul>`;
}

/** The field of a new comment opened from the strip, right under it (S76). */
export const laneFormHtml = () => composer?.lane && !composer.parent && !composer.edit ? formHtml(composer.at) : '';

// Commenting never moves the member's place (S76, G25 §4.4): the field takes
// the focus without scrolling, and nothing here scrolls the page.
function redrawList() {
  const el = document.getElementById('rCms');
  if (el) el.innerHTML = listHtml();
  const slot = document.getElementById('rCf');
  if (slot) slot.innerHTML = laneFormHtml();
  host.redraw();
  const ta = document.querySelector<HTMLTextAreaElement>(FIELD);
  if (ta && composer) { ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length) }
}

function inView(el: Element | null) {
  const r = el?.getBoundingClientRect();
  return !!r && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
}

/** Start a new comment at t: under the strip when it is in view (a click in
 * it, or C), else in the list (Opmerking hier, or C with the strip scrolled away). */
export function compose(t: number, fromList = false) {
  composer = { at: Math.max(0, Math.round(t * 10) / 10), lane: !fromList && inView(document.getElementById('rCl')) };
  redrawList();
}

/** Jump to a comment and highlight it. */
export function show(id: number) {
  const c = list.find(x => x.id === id);
  if (!c) return;
  focus = id;
  if (c.at != null) host.seek(c.at);
  redrawList();
  document.querySelector(`#rCms [data-cmi="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

/** Clicks in the main pane; true when it was a comment action. */
export async function commentAction(b: HTMLElement): Promise<boolean> {
  const a = b.dataset.a, li = b.closest<HTMLElement>('[data-cmi]'), id = li ? +li.dataset.cmi! : 0;
  if (b.dataset.cm) { show(+b.dataset.cm); return true }
  switch (a) {
    case 'cmnew': compose(host.now(), true); return true;
    case 'cmgeneral': composer = {}; redrawList(); return true;
    case 'cmtimed': timedOnly = !timedOnly; redrawList(); return true;
    case 'cmcancel': composer = null; dropDraft('take', forRec); redrawList(); return true;
    case 'cmseek': focus = id; host.seek(+b.dataset.t!); redrawList(); return true;
    case 'cmreply': composer = { at: list.find(c => c.id === id)?.at, parent: id }; redrawList(); return true;
    case 'cmedit': composer = { edit: id }; redrawList(); return true;
    case 'cmdel': {
      if (b.dataset.armed !== '1') { b.dataset.armed = '1'; b.textContent = uiText('setlist.really'); setTimeout(() => { if (b.isConnected) { b.dataset.armed = ''; b.textContent = uiText('firstday.delete') } }, 4000); return true }
      const r = await api('DELETE', `/api/messages/${id}`);
      if (!r.ok) { toast(uiText('uiLiedjes.verwijderenLukteNiet')); return true }
      await loadComments(forRec); redrawList(); return true;
    }
  }
  return false;
}

/** Form submits in the main pane; true when it was a comment form. */
export async function commentSubmit(f: HTMLFormElement): Promise<boolean> {
  const kind = f.dataset.cf;
  if (!kind || !composer || composer.posting) return !!kind;
  const text = f.querySelector('textarea')!.value, body = text.trim();
  if (!body) return true;
  const c = composer, id = forRec, who = owner();
  const current = () => id === forRec && who === owner();
  c.draft = text;
  c.posting = true;
  f.querySelector<HTMLButtonElement>('[type=submit]')!.disabled = true;
  if (!c.edit && !conv) {
    const g = await api<{ id: number }>('POST', `/api/recordings/${id}/conv`);
    if (!current() || c !== composer) return true;
    if (g.ok) conv = g.j.id;
  }
  const r = c.edit
    ? await api<Msg>('PUT', `/api/messages/${c.edit}`, { text: body })
    : conv ? await api<Msg>('POST', `/api/convs/${conv}/messages`, { text: body, ...(c.at != null && !c.parent ? { at: c.at } : {}), ...(c.parent ? { parent: c.parent } : {}) })
    : { ok: false, status: 0, j: null as unknown as Msg };
  if (!current()) return true;
  c.posting = false;
  if (!r.ok) {
    if (c === composer) {
      const btn = document.querySelector<HTMLButtonElement>(':is(#rCms,#rCf) .rcf [type=submit]');
      if (btn) btn.disabled = false;
    }
    toast(r.status === 0 ? uiText('uiOpnames.geenVerbindingPlaatsenLukteNiet') : uiText('uiOpnames.plaatsenLukteNiet'), 6000, 'shake');
    return true;
  }
  // Another draft can open while either the POST or the list refresh is
  // in flight. Only the exact submitted text belongs to this response.
  if (composer === c && c.draft === text) {
    composer = null;
    if (who === owner()) dropDraft('take', id);
    if (!c.edit && !c.parent) focus = r.j.id;
  }
  await loadComments(id);
  if (current()) {
    if (!composer) redrawList();
    else {
      const btn = document.querySelector<HTMLButtonElement>(':is(#rCms,#rCf) .rcf [type=submit]');
      if (btn && composer === c) btn.disabled = false;
      host.redraw();
    }
  }
  return true;
}

/** Someone else changed comments of this recording. Keeps an open composer. */
export async function commentsChanged(id: number) {
  if (id !== forRec) return;
  await loadComments(id);
  if (forRec !== id) return;
  const typing = document.activeElement?.closest(':is(#rCms,#rCf) .rcf');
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
.rcf{display:grid;gap:6px;max-width:820px}#rCf{color:var(--ink)}#rCf:empty{display:none}#rCf>.rcf{margin:2px 0 8px}.rcf textarea{width:100%;min-height:54px;resize:vertical;border:1px solid var(--line);border-radius:9px;padding:6px 8px;background:var(--bg)}`;
