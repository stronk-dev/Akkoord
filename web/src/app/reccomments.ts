import { t as uiText, tn, uiAttribute } from './i18n.ts';
// The discussion of a recording, SoundCloud style: one conversation (the
// generic model, conv.ts / /api/convs) anchored to the recording. Messages
// with a time sit in the lane under the waveform: a moment as an avatar, a
// stretch (at … end, seconds) as a bar with the avatar at its start, and a tap
// on a stretch repeats it until stopped (G25 B2). The composer under the lane
// is always there, labelled with the playhead time; a click in the lane or C
// pins a moment, a drag or Van/Tot a stretch (lanes.ts). Messages without a
// time are the general discussion, in the same list ("alleen op tijd" hides
// them). Replies, edit and delete your own. Who sees it follows the recording
// (RecordingVisible on the server). Other members see changes live (topic "talk").

import { esc, api, app, owner, toast, actToast } from './core.ts';
import { icon } from './icons.ts';
import { avatar } from './avatar.ts';
import { onLive } from './live.ts';
import { renderBody } from './convtext.ts';
import { convCss } from './convcss.ts';
import { mentionAuto, mentionWrap, type MentionPerson } from './mentionfield.ts';
import { replaceCodes } from './emoji.ts';
import type { Msg } from './conv.ts';
import { verb, byPointer } from './touch.ts';
import { bindLane, rangeOf, vanTot, setEdge, nudge, spanPct, type Range } from './lanes.ts';
import { rolesOf, onRoles, type RoleSet } from './remarkroles.ts';
import { remarkInk } from './remarkmarks.ts';
import { roleLaneView, roleChipHtml, ROLELANE_CSS } from './rolelanes.ts';
import { keepDraft, takeDraft, dropDraft } from './drafts.ts';
import { deleteLater, deleting } from './undo.ts';

export interface Cm { id: number; parent?: number; at?: number; end?: number; body: string; deleted?: boolean; member: number; name: string; created_at: number; edited?: boolean; role?: string }
interface Host {
  recId(): number; seek(t: number): void; now(): number; clock(t: number): string; redraw(): void;
  /** The waveform's visible window [a, b] and the recording's length, seconds. */
  win(): readonly [number, number]; duration(): number;
  /** Repeat a stretch until stopped (null: stop and pause); whether that stretch is repeating now. */
  loop(r: { start: number; end: number } | null): void; looping(r: { start: number; end: number }): boolean;
  /** Where its lane, composer and list live (the take page's view, or the song dock): every query stays inside. */
  root(): ParentNode;
  /** Bekijken after posting, where there is no list (the dock opens the take page). */
  view?(id: number): void;
  /** A pupil's take (S98 P5): the bar says the pupil sees it; no replies, no mentions. */
  pupil?(): boolean;
  /** The band song sung at t on this recording (its parts are the remarks' role lanes, G25 B8); 0: none. */
  song?(t: number): number;
}
const pupilTake = () => !!host?.pupil?.();

let host: Host;
let pageHost: Host; // the take page's; the song dock borrows the composer while it plays a take (G25 B3)
const $in = <T extends Element = HTMLElement>(sel: string) => host?.root().querySelector<T>(sel) ?? null;
let list: Cm[] = [];
let through = 0, request = 0;
let forRec = 0;
let conv = 0; // the recording's conversation, 0 until someone writes
let timedOnly = false;
// The list's own field: a reply, an edit, a general remark, or Opmerking hier from the list.
let composer: { at?: number; parent?: number; edit?: number; draft?: string; posting?: boolean } | null = null;
// The composer under the lane (#rCf, always there): at unset follows the playhead; at alone is a
// moment, at and end a stretch; van is Van tapped and Tot not yet. Typing freezes the time.
let bar: { at?: number; end?: number; van?: number; posting?: boolean } = {};
let barDraft = '';
// The part the bar's remark is for (G25 B8): '' is Hele band; set by the chip or by the lane it was made in.
let barRole = '';
let preview: Range | null = null; // a drag along the lane, under way
const FIELD = ':is(.rcmsec,.rcfs) .rcf textarea';
const LIST_FIELD = '.rcmsec .rcf textarea';
const BAR = '.rcfs > form.rcbar';
const tenth = (t: number) => Math.max(0, Math.round(t * 10) / 10);
let focus = 0;
let player: { path: string; recording: number; refresh(): void } | undefined;
// Who a comment may tag: the people of the recording's conversation (whom the
// server tells), or the band before anyone wrote. Also renders posted mentions.
let people: MentionPerson[] = [];
let peopleFor = '';
async function recPeople(): Promise<MentionPerson[]> {
  if (pupilTake()) return []; // nobody else may be told of a pupil's take
  const key = `${forRec}:${conv}`;
  if (peopleFor === key) return people;
  const r = await api<MentionPerson[]>('GET', conv ? `/api/convs/${conv}/people` : '/api/members', undefined, true);
  if (`${forRec}:${conv}` !== key) return people;
  people = r.ok && Array.isArray(r.j) ? r.j.map(p => ({ id: p.id, name: p.name, band: p.band, avatar: p.avatar })) : [];
  peopleFor = key;
  return people;
}

export const comments = () => list;
/** Lend the composer and lane to another place (the song dock), or give them back to the take page (null). */
export function useCommentHost(h: Host | null) { host = h ?? pageHost }
export const commentHostIs = (h: Host) => host === h;
export function initComments(h: Host) {
  host = pageHost = h;
  convCss(); // posted bodies use the conversation's styles (mentions, code, links)
  mentionAuto(FIELD, ta => ({ people: recPeople, me: () => app.me?.id ?? 0, edit: ta.closest<HTMLElement>('form')?.dataset.cf === 'edit' }));
  document.addEventListener('input', e => {
    const t = e.target;
    if (!(t instanceof HTMLTextAreaElement) || !t.matches(FIELD) || !host.root().contains(t)) return;
    if (t.closest('.rcbar')) {
      barDraft = t.value;
      // The time freezes when you start typing (G25 §4.3).
      if (t.value.trim() && bar.at == null && bar.van == null) { bar = { at: tenth(host.now()) }; paintBar(); paintDraft() }
      keepBar(forRec);
      return;
    }
    if (composer) { composer.draft = t.value; keepTake(forRec, composer) }
  });
  // The part chip (G25 B8): the remark is for that part; its lane opens and the draft moves there.
  document.addEventListener('change', e => {
    const t = e.target;
    if (!(t instanceof HTMLSelectElement) || t.dataset.a !== 'cmrole' || !host?.root().contains(t)) return;
    barRole = t.value; repaintLanes();
  });
  onRoles(() => { if (host && forRec) { repaintLanes(); paintBar() } });
  onLive(e => {
    if (e.type !== 'changed') return;
    if (e.topic === 'talk' && conv && e.path === `/api/convs/${conv}`) commentsChanged(forRec);
    if (player && e.path && (e.path === player.path || e.path === `/api/recordings/${player.recording}/conv` || e.path === `/api/recordings/${player.recording}/share`)) player.refresh();
  });
}

const toCm = (m: Msg): Cm => ({ id: m.id, parent: m.parent, at: m.at, end: m.end, body: m.body, deleted: m.deleted, member: m.author, name: m.author_name, created_at: m.created_at, edited: !!m.edited_at, ...(m.role ? { role: m.role } : {}) });

// The open composer's text stays on this device under this band and member's key
// (W54, drafts.ts): a band switch or a reload brings it back on this take, with
// where it was (the bar's moment or stretch, a reply, an edit). One composer per take.
function keepTake(rec: number, c: NonNullable<typeof composer>) {
  if (rec > 0) keepDraft('take', rec, c.draft ?? '', { ...(c.at != null ? { at: c.at } : {}), ...(c.parent ? { parent: c.parent } : {}), ...(c.edit ? { edit: c.edit } : {}) });
}
function keepBar(rec: number) {
  if (rec <= 0) return;
  // An empty bar leaves a reply's or an edit's draft alone.
  if (!barDraft.trim()) { if (takeDraft('take', rec)?.m?.bar === true) dropDraft('take', rec); return }
  keepDraft('take', rec, barDraft, { bar: true, ...(bar.at != null ? { at: bar.at } : {}), ...(bar.at != null && bar.end != null ? { end: bar.end } : {}) });
}
function takeBack(rec: number) {
  const d = takeDraft('take', rec), m = d?.m ?? {};
  if (!d?.v.trim()) return;
  const n = (k: string) => typeof m[k] === 'number' ? m[k] as number : undefined;
  const at = n('at'), end = n('end');
  if (m.bar === true || m.lane === true) { barDraft = d.v; bar = at != null ? { at, ...(end != null ? { end } : {}) } : {}; return }
  composer = { draft: d.v, at, parent: n('parent'), edit: n('edit') };
}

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
  if (forRec !== id) { through = 0; list = []; composer = null; focus = 0; conv = 0; timedOnly = false; bar = {}; barDraft = ''; barRole = ''; preview = null; takeBack(id) }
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
// A delete waiting for its Ongedaan maken (undo.ts) is off the lane and the list already.
const shown = () => list.filter(c => !deleting(`/api/messages/${c.id}`));
const top = () => shown().filter(c => !c.parent && (!timedOnly || c.at != null)).sort(byTime);
const replies = (id: number) => shown().filter(c => c.parent === id);
const who = (c: Cm) => ({ id: c.member, name: c.name || uiText('uiOpnames.oudLid') });

const isRange = (c: Cm) => c.at != null && c.end != null && c.end > c.at;
/** Where a comment sits: 0:48, or 0:48–1:04 for a stretch. */
const spot = (c: { at?: number; end?: number }) => c.at == null ? '' : c.end != null && c.end > c.at ? `${host.clock(c.at)}–${host.clock(c.end)}` : host.clock(c.at);

/** The parts of the song at the playhead (or the bar's moment): the chip's names, my own. */
const rolesNow = (): RoleSet | null => host?.song ? rolesOf(host.song(bar.at ?? bar.van ?? host.now())) : null;
const timedTop = () => list.filter(c => !c.parent && c.at != null).sort(byTime);

/** Avatars along a lane, and a bar for each stretch, for the visible window [a, b]. */
function pinsHtml(cs: readonly Cm[], a: number, b: number): string {
  const w = b - a || 1;
  return cs.filter(c => c.at != null && (isRange(c) ? c.end! >= a && c.at <= b : c.at >= a && c.at <= b)).map(c => {
    const at = c.at!;
    const n = replies(c.id).length;
    const tip = `${esc(c.name)} ${uiText('uiLiedjes.bij')} ${spot(c)}: ${esc(c.deleted ? uiText('uiOpnames.verwijderdeOpmerking') : c.body.slice(0, 80))}${n ? ` · ${esc(tn('remark.replies', n))}` : ''}`;
    const label = `${uiAttribute('uiOpnames.opmerkingVan')} ${esc(c.name)} ${uiText('uiLiedjes.bij')} ${spot(c)}${c.role ? ` · ${esc(c.role)}` : ''}`;
    if (isRange(c)) {
      const s = spanPct(at, c.end!, a, b)!;
      const on = host.looping({ start: at, end: c.end! });
      return `<button class="rcm rng${focus === c.id ? ' on' : ''}${on ? ' loop' : ''}" style="left:${s.left}%;width:${s.width}%" data-cm="${c.id}" aria-pressed="${on}" aria-label="${label}, ${uiAttribute('rcbar.repeat')}" data-tip="${tip}">${avatar(who(c), 20)}</button>`;
    }
    return `<button class="rcm${focus === c.id ? ' on' : ''}" style="left:${((at - a) / w) * 100}%" data-cm="${c.id}" aria-label="${label}" data-tip="${tip}">${avatar(who(c), 20)}</button>`;
  }).join('');
}

/** Hele band's pins (remarks for no part), for the visible window [a, b]. */
export function laneHtml(a: number, b: number): string {
  return pinsHtml(timedTop().filter(c => !c.role?.trim()), a, b);
}

// ---------- role lanes (G25 B8, rolelanes.ts) ----------
const roleView = roleLaneView<Cm>({
  items: timedTop, pins: cs => { const [a, b] = host.win(); return pinsHtml(cs, a, b) },
  roles: rolesNow, draft: () => barRole, setDraft: r => { barRole = r; paintBar() },
  over: () => $in<HTMLElement>('.rcd'),
  time: (x, w) => { const [a, b] = host.win(); return a + (x / (w || 1)) * (b - a) },
  enabled: () => !!forRec && host.duration() > 0, duration: () => host.duration(),
  moment: t => compose(t), preview: r => { preview = r; paintDraft() }, range: r => pinBar({ at: r.at, end: r.end }),
});
/** Draw the lanes for the window shown: Hele band's pins (plus the host's extra marks) and the parts' lanes under it. */
export function drawLanes(lane: HTMLElement, extra = '') {
  roleView.draw(lane, extra);
  paintDraft();
}
function repaintLanes() { roleView.repaint(); paintDraft() }

/** Above the lane: the stretch or moment being written, its grips, and the ghost pin at the pointer. */
export const laneOverlayHtml = () => `<div class="rcd" id="rCd" aria-hidden="true"><span class="rgh" hidden></span><span class="rcdp" hidden></span><span class="rcdr" hidden><span class="rgrip" data-grip="at"></span><span class="rgrip" data-grip="end"></span></span></div>`;

/** Draw the draft on the lane (no rebuild, so a grip being dragged keeps its pointer). */
export function paintDraft() {
  const over = $in('.rcd');
  if (!over || !host) return;
  const [a, b] = host.win(), w = b - a || 1;
  const rng = over.querySelector<HTMLElement>('.rcdr')!, pin = over.querySelector<HTMLElement>('.rcdp')!;
  const r: Range | null = preview ?? (bar.end != null && bar.at != null ? { at: bar.at, end: bar.end } : bar.van != null ? { at: bar.van, end: Math.max(bar.van, host.now()) } : null);
  const s = r ? spanPct(r.at, r.end, a, b) : null;
  rng.hidden = !s;
  if (s) { rng.style.left = s.left + '%'; rng.style.width = s.width + '%' }
  rng.classList.toggle('grips', !preview && bar.end != null);
  const m = !r && bar.at != null ? bar.at : null;
  pin.hidden = m == null || m < a || m > b;
  if (m != null) pin.style.left = ((m - a) / w) * 100 + '%';
}

/** Bind the lane's pointer gestures (recordings.ts, once per page render). */
export function bindCommentLane(lane: HTMLElement, enabled: () => boolean, time: (x: number, w: number) => number) {
  const over = $in('.rcd');
  if (!over) return;
  const ghost = over.querySelector<HTMLElement>('.rgh')!;
  bindLane(lane, over, {
    time, enabled, duration: () => host.duration(),
    hover(t, x) { ghost.hidden = t == null || over.parentElement !== lane.parentElement; if (t != null) { ghost.textContent = `+ ${host.clock(t)}`; ghost.style.left = x + 'px' } },
    preview(r) { preview = r; paintDraft() },
    range(r) { pinBar({ at: r.at, end: r.end }) },
    grip(edge, t) {
      if (bar.at == null || bar.end == null) return;
      const r = setEdge({ at: bar.at, end: bar.end }, edge, t, host.duration());
      bar = { at: r.at, end: r.end }; paintBar(); paintDraft();
    },
  });
}

// ---------- the composer under the lane ----------
const barPlaceholder = () => bar.van != null ? uiText('rcbar.vanOpen', { t: host.clock(bar.van) })
  : bar.at != null ? uiText('uiOpnames.watValtJeOpBijvoorbeeld') : uiText('rcbar.at', { t: host.clock(host.now()) });
const STEP_LABEL = { at: [() => uiAttribute('rcbar.atEarlier'), () => uiAttribute('rcbar.atLater')], end: [() => uiAttribute('rcbar.endEarlier'), () => uiAttribute('rcbar.endLater')] };
function barSpotHtml() {
  if (bar.at == null) return '';
  if (bar.end == null) return `<b class="rtime">${host.clock(bar.at)}</b>`;
  const step = (edge: 'at' | 'end', d: 1 | -1) => `<button type="button" class="sm rcstep" data-a="cmstep" data-edge="${edge}" data-d="${d}" aria-label="${STEP_LABEL[edge][d > 0 ? 1 : 0]()}"></button>`;
  return `<span class="rtime rcst">${step('at', -1)}<b>${host.clock(bar.at)}</b>${step('at', 1)}–${step('end', -1)}<b>${host.clock(bar.end)}</b>${step('end', 1)}</span>`;
}
function barRow2() {
  return `${barSpotHtml()}${pupilTake() ? '' : roleChipHtml(rolesNow()?.names ?? [], barRole, 'data-a="cmrole"')}<span class="grow"></span><button class="sm" type="button" data-a="cmcancel">${uiText('firstsub.cancel')}</button><button class="pri sm" type="submit" ${bar.posting ? 'disabled' : ''}>${uiText('firstchannel.post')}</button>`;
}
/** The composer under the lane, always there (S82, G25 §4.3). */
export function composerHtml() {
  if (!host) return '';
  const me = app.me ? { id: app.me.id, name: app.me.name } : { id: 0, name: '' };
  const open = bar.at != null || bar.van != null;
  return `<form class="rcf rcbar" data-cf="bar"${bar.at != null ? ` data-at="${bar.at}"` : ''}${bar.end != null ? ` data-end="${bar.end}"` : ''}>
    ${pupilTake() ? `<p class="small rcsees" id="rcSees">${icon('eye')} ${uiText('lbinbox.composer')}</p>` : `<p class="small rcsees" id="rcSees">${icon('people')} ${uiText('whoSees.recording')}</p>`}<div class="rcb1">${avatar(me, 24)}${mentionWrap(`<textarea maxlength="2000" rows="1" placeholder="${esc(barPlaceholder())}" aria-label="${uiAttribute('uiOpnames.opmerking')}" aria-describedby="rcSees">${esc(barDraft)}</textarea>`)}
      <button type="button" class="sm" data-a="cmvan" aria-pressed="${bar.van != null}" data-tip="${uiAttribute('rcbar.vanTip')}">${uiText('rcbar.van')}</button><button type="button" class="sm" data-a="cmtot" ${bar.van == null ? 'disabled' : ''} data-tip="${uiAttribute('rcbar.totTip')}">${uiText('rcbar.tot')}</button></div>
    <div class="rcb2"${open ? '' : ' hidden'}>${barRow2()}</div></form>`;
}
/** Update the composer in place: the typed text and the focus stay. */
function paintBar() {
  keepBar(forRec);
  const f = $in<HTMLFormElement>(BAR);
  if (!f) { const slot = $in('.rcfs'); if (slot) slot.innerHTML = composerHtml(); return }
  if (bar.at != null) f.dataset.at = String(bar.at); else delete f.dataset.at;
  if (bar.end != null) f.dataset.end = String(bar.end); else delete f.dataset.end;
  const ta = f.querySelector('textarea')!, ph = barPlaceholder();
  if (ta.placeholder !== ph) ta.placeholder = ph;
  f.querySelector('[data-a=cmvan]')!.setAttribute('aria-pressed', String(bar.van != null));
  f.querySelector<HTMLButtonElement>('[data-a=cmtot]')!.disabled = bar.van == null;
  const row = f.querySelector<HTMLElement>('.rcb2')!;
  row.hidden = bar.at == null && bar.van == null;
  row.innerHTML = barRow2();
}
function barField() { return $in<HTMLTextAreaElement>(`${BAR} textarea`) }
function pinBar(b: typeof bar) {
  bar = b; paintBar(); paintDraft();
  barField()?.focus({ preventScroll: true });
}
let lastTick = '';
/** The playhead moved (recordings.ts tickUI): the label follows it, and an open Van grows. */
export function barTick() {
  if (!host || (bar.at != null && bar.van == null)) return;
  const k = host.clock(host.now()) + '|' + bar.van;
  if (k === lastTick) return;
  lastTick = k;
  const ta = barField();
  if (ta) ta.placeholder = barPlaceholder();
  if (bar.van != null) paintDraft();
}

function formHtml(at: number | undefined, value = '', label = uiText('firstchannel.post'), kind = 'new') {
  return `<form class="rcf" data-cf="${kind}">
    ${kind === 'new' ? `<span class="small">${at != null ? `${uiText('uiOpnames.opmerkingBij')} <b class="rtime">${host.clock(at)}</b>` : uiText('uiOpnames.opmerkingOverDeHeleOpname')}</span>` : ''}
    ${kind === 'new' ? `<span class="small rcsees" id="rcSeesForm">${icon('people')} ${uiText(pupilTake() ? 'lbinbox.composer' : 'whoSees.recording')}</span>` : ''}
    ${mentionWrap(`<textarea maxlength="2000" rows="2" placeholder="${kind === 'reply' ? uiAttribute('remark.replyPlaceholder') : uiAttribute('uiOpnames.watValtJeOpBijvoorbeeld')}" aria-label="${uiAttribute('uiOpnames.opmerking')}"${kind === 'new' ? ' aria-describedby="rcSeesForm"' : ''}>${esc(composer?.draft ?? value)}</textarea>`)}
    <span class="row"><button class="pri sm" type="submit" ${composer?.posting ? 'disabled' : ''}>${label}</button><button class="sm" type="button" data-a="cmcancel">${uiText('firstsub.cancel')}</button></span></form>`;
}

function itemHtml(c: Cm, reply = false): string {
  const mine = c.member === app.me?.id && !c.deleted, editing = composer?.edit === c.id;
  const edited = c.edited ? ` <span class="small">(${uiText('copy.edited')})</span>` : '';
  return `<li data-cmi="${c.id}" class="${reply ? 'rr' : ''}${focus === c.id ? ' on' : ''}">
    ${avatar(who(c), reply ? 22 : 28)}
    <div class="rcb">
      <div class="rch"><b>${esc(c.name || uiText('uiOpnames.oudLid'))}</b>${!reply && c.role ? ` <span class="rcrt" style="--rlc:${remarkInk(c.role).paint}">${esc(c.role)}</span>` : ''}${reply || c.at == null ? '' : ` <button class="lnk rtime" data-a="cmseek" data-t="${c.at}"${isRange(c) ? ` data-end="${c.end}" data-tip="${uiAttribute('rcbar.repeat')}"` : ` data-tip="${uiAttribute('uiOpnames.hierheenSpoelen')}"`}>${spot(c)}</button>`}${edited}</div>
      ${editing ? formHtml(c.at, c.body, uiText('firstcard.save'), 'edit') : c.deleted ? `<p class="small"><i>${uiText('uiOpnames.verwijderdeOpmerking')}</i></p>` : `<div class="cvbody">${renderBody(c.body, people, app.me?.id ?? 0, replaceCodes)}</div>`}
      ${editing ? '' : `<span class="rca">${!reply && !c.deleted && !pupilTake() ? `<button class="lnk" data-a="cmreply">${uiText('uiOpnames.reageren')}</button>` : ''}${mine ? `<button class="lnk" data-a="cmedit">${uiText('firstchannel.edit')}</button><button class="lnk" data-a="cmdel">${uiText('firstday.delete')}</button>` : ''}</span>`}
      ${!reply ? `<ul class="rcr">${replies(c.id).map(r => itemHtml(r, true)).join('')}${composer?.parent === c.id ? `<li class="rr">${formHtml(c.at, '', uiText('uiOpnames.reageren'), 'reply')}</li>` : ''}</ul>` : ''}
    </div></li>`;
}

/** The comments section under the chapters. */
export function listHtml(): string {
  // The filter only means something with both kinds; otherwise it switches itself off.
  const general = list.some(c => !c.parent && c.at == null), timed = list.some(c => !c.parent && c.at != null);
  if (!general || !timed) timedOnly = false;
  const t = top();
  return `<h3>${icon('chat')} ${uiText('uiOpnames.opmerkingen')} <span class="small">${t.length || ''}</span></h3>
    ${composer && !composer.parent && !composer.edit ? formHtml(composer.at) : `<span class="row"><button class="sm" data-a="cmnew" data-tip="${esc(uiText('recComments.hereTip', { verb: verb('clickLow') }))}">${icon('chat')} ${uiText('uiOpnames.opmerkingHier')}</button>
      <button class="sm" data-a="cmgeneral" data-tip="${uiAttribute('uiOpnames.eenOpmerkingOverDeHele')}">${uiText('uiOpnames.algemeneOpmerking')}</button>
      ${general && timed ? `<button class="sm${timedOnly ? ' on' : ''}" data-a="cmtimed" aria-pressed="${timedOnly}">${uiText('uiOpnames.alleenOpTijd')}</button>` : ''}</span>`}
    <ul class="rcms">${t.map(c => itemHtml(c)).join('') || `<li class="small pad">${uiText('uiOpnames.nogGeenOpmerkingen')} ${byPointer(uiText('uiOpnames.klikInDeStrookOnder'), uiText('uiOpnames.tikInDeStrookOnder'))}</li>`}</ul>`;
}

// Commenting never moves the member's place (S76, G25 §4.4): the field takes
// the focus without scrolling, and nothing here scrolls the page. The composer
// under the lane is updated in place, never rebuilt, so its text and focus stay.
function redrawList(focusList = true) {
  // A redraw from elsewhere (a bandmate's comment) keeps the field the member is typing in focused, the caret
  // where it was, so an open @ picker opens again on the field drawn anew.
  const was = $in<HTMLTextAreaElement>(LIST_FIELD), typing = !!was && document.activeElement === was ? [was.selectionStart, was.selectionEnd] as const : null;
  const el = $in('.rcmsec');
  if (el) el.innerHTML = listHtml();
  paintBar();
  host.redraw();
  const ta = $in<HTMLTextAreaElement>(LIST_FIELD);
  if (ta && composer && typing && ta !== was) { ta.focus({ preventScroll: true }); ta.setSelectionRange(typing[0], typing[1]) }
  else if (ta && composer && focusList) { ta.focus({ preventScroll: true }); ta.setSelectionRange(ta.value.length, ta.value.length) }
}

/**
 * Draws the page anew (the server derived something, a helper changed) while the member may be typing in a
 * comment field: the same field drawn anew gets the focus and the caret back, so an open @ picker opens again.
 */
export function keepTyping(draw: () => void) {
  const all = () => [...(host?.root().querySelectorAll<HTMLTextAreaElement>(FIELD) ?? [])];
  const before = all(), was = document.activeElement, i = before.findIndex(t => t === was);
  const caret = i >= 0 ? [before[i].selectionStart, before[i].selectionEnd] as const : null;
  draw();
  if (!caret || before[i].isConnected) return;
  const after = all(), ta = after.length === before.length ? after[i] : undefined;
  if (!ta || ta.value !== before[i].value) return;
  ta.setSelectionRange(caret[0], caret[1]);
  ta.focus({ preventScroll: true });
}

function inView(el: Element | null) {
  const r = el?.getBoundingClientRect();
  return !!r && r.height > 0 && r.bottom > 0 && r.top < innerHeight;
}

/** Start a new comment at t: in the composer under the strip when it is in view (a click in
 * it, or C), else in the list (Opmerking hier, or C with the strip scrolled away). */
export function compose(t: number, fromList = false) {
  if (!fromList && inView($in('.rcl')) && $in(BAR)) { pinBar({ at: tenth(t) }); return }
  composer = { at: tenth(t) };
  redrawList();
}

/** A stretch repeats until a second tap stops it ("Herhalen tot je stopt"); the page stays. */
function toggleRepeat(c: { at?: number; end?: number }) {
  const r = { start: c.at!, end: c.end! };
  if (host.looping(r)) host.loop(null);
  else { host.loop(r); toast(uiText('rcbar.repeating', { t: spot(c) }), 3000) }
}

/** Jump to a comment and highlight it; a stretch repeats instead, without moving the page. */
export function show(id: number) {
  const c = list.find(x => x.id === id);
  if (!c) return;
  focus = id;
  if (isRange(c)) { toggleRepeat(c); redrawList(false); return }
  if (c.at != null) host.seek(c.at);
  redrawList();
  $in(`.rcmsec [data-cmi="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

/** Bekijken: the one way the page goes to the list, asked for. */
function reveal(id: number) {
  focus = id;
  if (host.view) { host.view(id); return }
  redrawList(false);
  $in(`.rcmsec [data-cmi="${id}"]`)?.scrollIntoView({ block: 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
}

/** Clicks in the main pane; true when it was a comment action. */
export async function commentAction(b: HTMLElement): Promise<boolean> {
  const a = b.dataset.a, li = b.closest<HTMLElement>('[data-cmi]'), id = li ? +li.dataset.cmi! : 0;
  if (b.dataset.cm) { show(+b.dataset.cm); return true }
  switch (a) {
    case 'cmnew': compose(host.now(), true); return true;
    case 'cmgeneral': composer = {}; redrawList(); return true;
    case 'cmtimed': timedOnly = !timedOnly; redrawList(); return true;
    case 'cmcancel':
      if (b.closest('.rcbar')) { bar = {}; barDraft = ''; barRole = ''; const ta = barField(); if (ta) ta.value = ''; paintBar(); repaintLanes(); return true }
      composer = null; dropDraft('take', forRec); redrawList(); return true;
    case 'cmseek':
      focus = id;
      if (b.dataset.end) { toggleRepeat({ at: +b.dataset.t!, end: +b.dataset.end }); redrawList(false); return true }
      host.seek(+b.dataset.t!); redrawList(); return true;
    case 'cmvan': {
      if (bar.van != null) { bar = {}; paintBar(); paintDraft(); return true } // Van again: undo it
      bar = { van: tenth(host.now()) }; paintBar(); paintDraft(); return true;
    }
    case 'cmtot': {
      if (bar.van == null) return true;
      const r = vanTot(bar.van, host.now(), host.duration());
      pinBar({ at: r.at, end: r.end }); return true;
    }
    case 'cmstep': {
      if (bar.at == null || bar.end == null) return true;
      const edge = b.dataset.edge === 'end' ? 'end' : 'at', r = nudge({ at: bar.at, end: bar.end }, edge, b.dataset.d === '-1' ? -1 : 1, host.duration());
      bar = { at: r.at, end: r.end }; paintBar(); paintDraft();
      $in(`${BAR} [data-a=cmstep][data-edge=${edge}][data-d="${b.dataset.d}"]`)?.focus({ preventScroll: true });
      return true;
    }
    case 'cmreply': composer = { at: list.find(c => c.id === id)?.at, parent: id }; redrawList(); return true;
    case 'cmedit': composer = { edit: id }; redrawList(); return true;
    case 'cmdel': {
      // At once, with a moment to take it back (W37): the lane and the list leave it out meanwhile.
      const rec = forRec;
      deleteLater({
        path: `/api/messages/${id}`, label: uiText('undo.remarkDeleted'),
        hide: () => { if (focus === id) focus = 0; redrawList(false) },
        restore: () => { if (forRec === rec) redrawList(false) },
        done: async ok => { if (ok && forRec === rec) { await loadComments(rec); redrawList(false) } },
      });
      return true;
    }
  }
  return false;
}

/** Form submits in the main pane; true when it was a comment form. */
export async function commentSubmit(f: HTMLFormElement): Promise<boolean> {
  const kind = f.dataset.cf;
  if (kind === 'bar') { await postBar(f); return true }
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
      const btn = $in<HTMLButtonElement>('.rcmsec .rcf [type=submit]');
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
      const btn = $in<HTMLButtonElement>('.rcmsec .rcf [type=submit]');
      if (btn && composer === c) btn.disabled = false;
      host.redraw();
    }
  }
  return true;
}

/** Post from the composer under the lane: at its moment or stretch, or the playhead. Nothing moves;
 * a toast says where it went, with Bekijken (G25 §4.4). */
async function postBar(f: HTMLFormElement) {
  if (bar.posting) return;
  const ta = f.querySelector('textarea')!, text = ta.value, body = text.trim();
  if (!body) { ta.focus({ preventScroll: true }); return }
  const id = forRec, who = owner(), current = () => id === forRec && who === owner();
  const at = bar.at ?? tenth(host.now()), end = bar.at != null ? bar.end : undefined, role = barRole.trim();
  const sent = bar;
  bar.posting = true;
  f.querySelector<HTMLButtonElement>('[type=submit]')?.setAttribute('disabled', '');
  if (!conv) {
    const g = await api<{ id: number }>('POST', `/api/recordings/${id}/conv`);
    if (!current()) return;
    if (g.ok) conv = g.j.id;
  }
  const r = conv ? await api<Msg>('POST', `/api/convs/${conv}/messages`, { text: body, at, ...(end != null ? { end } : {}), ...(role ? { role } : {}) }) : { ok: false, status: 0, j: null as unknown as Msg };
  if (!current()) return;
  sent.posting = false;
  if (!r.ok) {
    if (bar === sent) $in(`${BAR} [type=submit]`)?.removeAttribute('disabled');
    toast(r.status === 0 ? uiText('uiOpnames.geenVerbindingPlaatsenLukteNiet') : uiText('uiOpnames.plaatsenLukteNiet'), 6000, 'shake');
    return;
  }
  // Only the exact text that was sent leaves the composer; anything typed since stays.
  const field = barField();
  if (bar === sent && (field?.value ?? barDraft) === text) {
    bar = {}; barDraft = ''; barRole = '';
    if (field) field.value = '';
    if (who === owner()) dropDraft('take', id);
  }
  focus = r.j.id;
  await loadComments(id);
  if (!current()) return;
  redrawList(false);
  paintDraft();
  const posted = r.j.id;
  repaintLanes();
  actToast(uiText(role ? 'roleLane.posted' : 'rcbar.posted', { t: spot({ at, end }), role }), [{ label: uiText('rcbar.view'), run: () => reveal(posted) }], 8000, 'nod');
}

/** Someone else changed comments of this recording. Keeps an open composer. */
export async function commentsChanged(id: number) {
  if (id !== forRec) return;
  await loadComments(id);
  if (forRec !== id) return;
  const typing = document.activeElement?.closest('.rcmsec .rcf');
  if (!typing) redrawList(); else host.redraw();
}

export const COMMENT_CSS = ROLELANE_CSS + `
.rclw{position:relative;max-width:1400px}
.rcl{position:relative;height:28px;margin:2px 0 4px;max-width:1400px;border-radius:8px;background:color-mix(in srgb,var(--card) 60%,transparent);cursor:pointer;touch-action:pan-y}
.rcl .rcm{position:absolute;top:2px;transform:translateX(-50%);min-height:0;height:24px;width:24px;padding:0;border:0;background:none;border-radius:50%;display:grid;place-items:center;cursor:pointer}
.rcl .rcm.rng{transform:none;border-radius:12px;justify-items:start;padding:0 0 0 2px;background:color-mix(in srgb,var(--acc) 22%,transparent);box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--acc) 55%,transparent);min-width:24px;z-index:0}
.rcl .rcm.rng.loop{background:color-mix(in srgb,#2f9e44 26%,transparent);box-shadow:inset 0 0 0 2px #2f9e44}
.rcl .rcm:hover,.rcl .rcm.on{z-index:2;outline:2px solid var(--acc);outline-offset:0}
.rcd{position:absolute;inset:2px 0 4px;pointer-events:none;z-index:3}
.rcd .rgh{position:absolute;top:50%;transform:translate(-50%,-50%);font:600 11px Inter,system-ui,sans-serif;color:var(--mut);border:1px dashed var(--mut);border-radius:9px;padding:2px 6px;background:var(--bg);white-space:nowrap;font-variant-numeric:tabular-nums}
.rcd .rcdp{position:absolute;top:50%;width:20px;height:20px;transform:translate(-50%,-50%);border:2px dashed var(--acc);border-radius:50%;background:color-mix(in srgb,var(--acc) 14%,var(--bg))}
.rcd .rcdr{position:absolute;top:2px;bottom:2px;border:2px dashed var(--acc);border-radius:8px;background:color-mix(in srgb,var(--acc) 16%,transparent)}
.rcd .rgrip{display:none;position:absolute;top:50%;width:30px;height:48px;transform:translate(-50%,-50%);pointer-events:auto;cursor:ew-resize;touch-action:none}
.rcd .rgrip::before{content:"";position:absolute;left:50%;top:50%;width:10px;height:32px;transform:translate(-50%,-50%);border-radius:5px;background:var(--acc);box-shadow:0 0 0 2px var(--bg),0 1px 4px rgba(0,0,0,.35)}
.rcd .rcdr.grips .rgrip{display:block}.rcd .rgrip[data-grip=at]{left:0}.rcd .rgrip[data-grip=end]{left:100%}
.rcbar .rcsees{margin:2px 2px 0;display:flex;gap:4px;align-items:center;color:var(--accent-text);font-weight:600}
.rcf.rcbar{display:grid;gap:4px;max-width:1400px;margin:2px 0 8px;border:1px solid var(--line);border-radius:10px;padding:4px 6px;background:var(--bg);color:var(--ink)}
.rcbar:focus-within{border-color:var(--acc);box-shadow:0 0 0 2px color-mix(in srgb,var(--acc) 25%,transparent)}
.rcb1{display:flex;gap:6px;align-items:center;min-height:36px}.rcb1>.mfw{flex:1;min-width:0}
.rcf.rcbar textarea{min-height:36px;max-height:9em;padding:7px 4px;border:0;border-radius:6px;background:transparent;resize:none;field-sizing:content;outline:none}
.rcbar [data-a=cmvan][aria-pressed=true]{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.rcb2{display:flex;gap:6px;align-items:center;flex-wrap:wrap}.rcb2[hidden]{display:none}.rcb2 .grow{flex:1}
.rcb2 .rtime{font-variant-numeric:tabular-nums;font-weight:600}
.rcst{display:inline-flex;align-items:center;gap:2px}.rcst b{padding:0 2px}
.rcst .rcstep{min-width:36px;padding:0}.rcst .rcstep[data-d="-1"]::before{content:"−"}.rcst .rcstep[data-d="1"]::before{content:"+"}
@media (max-width:600px){.rcb2>.rcst{flex:1 1 100%;justify-content:space-between}}
.rcms,.rcr{list-style:none;padding:0;margin:6px 0;display:grid;gap:8px;max-width:820px}
.rcr{margin:4px 0 0;gap:6px}
.rcms>li,.rcr>li{display:flex;gap:8px;align-items:flex-start}
.rcms>li.on>.rcb{box-shadow:inset 3px 0 0 var(--acc);padding-left:8px}
.rcb{flex:1;display:grid;gap:2px}.rcb p{margin:0;overflow-wrap:anywhere}
.rch{display:flex;gap:8px;align-items:baseline}
.rca{display:flex;gap:10px}.lnk{border:0;background:none;padding:0;min-height:0;color:var(--sup);font-size:13px;cursor:pointer}
.rcf{display:grid;gap:6px;max-width:820px}.rcfs{color:var(--ink)}.rcfs:empty{display:none}.rcf textarea{width:100%;min-height:54px;resize:vertical;border:1px solid var(--field);border-radius:9px;padding:6px 8px;background:var(--bg)}`;
