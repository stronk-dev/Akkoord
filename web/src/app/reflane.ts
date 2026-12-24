import { t as uiText, uiAttribute } from './i18n.ts';
// The reference lane in the play-along dock (G25 B7, DESIGN §4f, UX §4bc).
// While the dock plays the song's original from its YouTube or Spotify link,
// the band's remarks on that original sit on a lane under the player, as on a
// take (takedock.ts): a moment as an avatar, a stretch as a bar that repeats
// until stopped (Q4). Under the lane, the remark the playhead is in (or the
// one tapped) reads in one line; a tap opens its thread (remarkpop.ts). The
// composer under it writes a remark at the original's time: a click is a
// moment, a drag or Van/Tot a stretch ("over een deel van youtube").
//
// The remarks are the song's layer (remarkmarks.ts, GET /api/songs/{id}/comments),
// posted with a `ref` anchor: the link's provider and id and the times, never
// a URL (S80). The lane is drawn from that data, so YouTube's remarks show
// only while YouTube plays and Spotify's only on Spotify. AGENTS rule 5:
// nothing new goes to YouTube or Spotify; the embed already playing is only
// sought, played and paused, as the dock's own loop does. The lane is there
// only while the clock is the original's (a working embed, or a whole
// Spotify song): a manual clock or a 30 s preview is not.

import { api, app, esc, toast, actToast } from './core.ts';
import { avatar } from './avatar.ts';
import { layerOf, loadRemarks, onRemarks, forMe, type Remark } from './remarkmarks.ts';
import { openRemark } from './remarkpop.ts';
import { bindLane, refOn, atPlayhead, vanTot, setEdge, nudge, spanPct, type Range } from './lanes.ts';
import { rolesOf, onRoles } from './remarkroles.ts';
import { roleLaneView, roleChipHtml } from './rolelanes.ts';

/** What the dock (follow.ts) gives while it plays a link: the original's clock and the dock's loop. */
export interface DockRef {
  song: number;
  /** The `ref` anchor's link: `yt:<id>` or `sp:<id>`. */
  link: string;
  /** YouTube, YouTube Music or Spotify. */
  label: string;
  now(): number; seek(t: number): void; playing(): boolean; play(): void; pause(): void;
  duration(): number;
  loop(): { a: number; b: number } | null; setLoop(l: { a: number; b: number } | null): void;
  clock(t: number): string;
}

let box: HTMLElement | null = null;
let ref: DockRef | null = null;
let laneKey = '', nowKey = '';
let focus = 0; // the remark tapped last: it reads under the lane until another plays
let bar: { at?: number; end?: number; van?: number; posting?: boolean } = {};
let preview: Range | null = null;
let barRole = ''; // the part the remark is for (G25 B8); '' Hele band
let hooked = false;
const tenth = (t: number) => Math.max(0, Math.round(t * 10) / 10);

type RefRemark = Remark & { anchor: { kind: 'ref'; link: string; at: number; end?: number } };
/** Every open remark on this link: Hele band's lane and the parts' lanes (G25 B8). */
const all = () => ref ? refOn(layerOf(ref.song)?.items ?? [], ref.link) as RefRemark[] : [];
/** Mine to read along: Hele band and my own part (the line under the lane). */
const items = () => all().filter(forMe);
const isRange = (a: { at: number; end?: number }) => a.end != null && a.end > a.at;
const spot = (a: { at: number; end?: number }) => !ref ? '' : isRange(a) ? `${ref.clock(a.at)}–${ref.clock(a.end!)}` : ref.clock(a.at);
/** The original's window: its length, or as far as the remarks and the playhead reach while it is unknown. */
function win(): [number, number] {
  if (!ref) return [0, 1];
  const d = ref.duration();
  if (d > 0) return [0, d];
  return [0, Math.max(1, ref.now(), ...all().map(r => r.anchor.end ?? r.anchor.at))];
}
const looping = (a: { at: number; end?: number }) => { const l = ref?.loop(); return !!l && isRange(a) && Math.abs(l.a - a.at) < 0.05 && Math.abs(l.b - a.end!) < 0.05 };
const $in = <T extends Element = HTMLElement>(sel: string) => box?.querySelector<T>(sel) ?? null;

function laneHtml(rs: readonly RefRemark[]): string {
  const [a, b] = win(), w = b - a || 1;
  return rs.map(r => {
    const x = r.anchor, me = { id: r.author, name: r.author_name || '' };
    const label = `${uiAttribute('uiOpnames.opmerkingVan')} ${esc(r.author_name)} ${uiText('uiLiedjes.bij')} ${spot(x)}`;
    const tip = `${esc(r.author_name)} ${uiText('uiLiedjes.bij')} ${spot(x)}: ${esc(r.body.slice(0, 80))}`;
    if (isRange(x)) {
      const s = spanPct(x.at, x.end!, a, b);
      if (!s) return '';
      const on = looping(x);
      return `<button type="button" class="rcm rng${focus === r.id ? ' on' : ''}${on ? ' loop' : ''}" style="left:${s.left}%;width:${s.width}%" data-cm="${r.id}" aria-pressed="${on}" aria-label="${label}, ${uiAttribute('rcbar.repeat')}" data-tip="${tip}">${avatar(me, 20)}</button>`;
    }
    if (x.at < a || x.at > b) return '';
    return `<button type="button" class="rcm${focus === r.id ? ' on' : ''}" style="left:${((x.at - a) / w) * 100}%" data-cm="${r.id}" aria-label="${label}" data-tip="${tip}">${avatar(me, 20)}</button>`;
  }).join('');
}

/** Under the lane: the remark the playhead is in, else the one tapped, in one line; a tap opens its thread. */
function nowHtml(): string {
  const rs = items(), t = ref?.now() ?? 0;
  const r = atPlayhead(rs, t) ?? all().find(x => x.id === focus);
  if (!r) return '';
  const n = r.replies ?? 0;
  return `<button type="button" class="rf-now" data-rfopen="${r.id}" aria-label="${uiAttribute('refLane.openRemark', { name: r.author_name, t: spot(r.anchor) })}">${avatar({ id: r.author, name: r.author_name || '' }, 20)}<b>${esc(r.author_name)}</b><span class="rf-t">${spot(r.anchor)}</span><span class="rf-b">${esc(r.body)}</span>${n ? `<span class="rf-n">· ${n}</span>` : ''}</button>`;
}

const placeholder = () => !ref ? '' : bar.van != null ? uiText('rcbar.vanOpen', { t: ref.clock(bar.van) })
  : bar.at != null ? uiText('uiOpnames.watValtJeOpBijvoorbeeld') : uiText('refLane.at', { src: ref.label, t: ref.clock(ref.now()) });
const STEP_LABEL = { at: [() => uiAttribute('rcbar.atEarlier'), () => uiAttribute('rcbar.atLater')], end: [() => uiAttribute('rcbar.endEarlier'), () => uiAttribute('rcbar.endLater')] };
function row2() {
  if (!ref) return '';
  let s = '';
  if (bar.at != null && bar.end == null) s = `<b class="rtime">${ref.clock(bar.at)}</b>`;
  else if (bar.at != null && bar.end != null) {
    const step = (edge: 'at' | 'end', d: 1 | -1) => `<button type="button" class="sm rcstep" data-rf="step" data-edge="${edge}" data-d="${d}" aria-label="${STEP_LABEL[edge][d > 0 ? 1 : 0]()}"></button>`;
    s = `<span class="rtime rcst">${step('at', -1)}<b>${ref.clock(bar.at)}</b>${step('at', 1)}–${step('end', -1)}<b>${ref.clock(bar.end)}</b>${step('end', 1)}</span>`;
  }
  return `${s}${roleChipHtml(rolesOf(ref.song)?.names ?? [], barRole, 'data-rfrole')}<span class="grow"></span><button class="sm" type="button" data-rf="cancel">${uiText('firstsub.cancel')}</button><button class="pri sm" type="submit" ${bar.posting ? 'disabled' : ''}>${uiText('firstchannel.post')}</button>`;
}
function composerHtml() {
  const me = app.me ? { id: app.me.id, name: app.me.name } : { id: 0, name: '' };
  return `<form class="rcf rcbar" data-cf="ref">
    <div class="rcb1">${avatar(me, 24)}<textarea maxlength="4000" rows="1" placeholder="${esc(placeholder())}" aria-label="${uiAttribute('refLane.label', { src: ref?.label ?? '' })}"></textarea>
      <button type="button" class="sm" data-rf="van" aria-pressed="false" data-tip="${uiAttribute('rcbar.vanTip')}">${uiText('rcbar.van')}</button><button type="button" class="sm" data-rf="tot" disabled data-tip="${uiAttribute('rcbar.totTip')}">${uiText('rcbar.tot')}</button></div>
    <div class="rcb2" hidden>${row2()}</div></form>`;
}
/** The composer in place: typed text and focus stay. */
function paintBar() {
  const f = $in<HTMLFormElement>('form[data-cf=ref]');
  if (!f) return;
  const ta = f.querySelector('textarea')!, ph = placeholder();
  if (ta.placeholder !== ph) ta.placeholder = ph;
  f.querySelector('[data-rf=van]')!.setAttribute('aria-pressed', String(bar.van != null));
  f.querySelector<HTMLButtonElement>('[data-rf=tot]')!.disabled = bar.van == null;
  const row = f.querySelector<HTMLElement>('.rcb2')!;
  row.hidden = bar.at == null && bar.van == null;
  row.innerHTML = row2();
}
/** The stretch or moment being written, on the lane (no rebuild, so a grip keeps its pointer). */
function paintDraft() {
  const over = $in('.rcd');
  if (!over || !ref) return;
  const [a, b] = win(), w = b - a || 1;
  const rng = over.querySelector<HTMLElement>('.rcdr')!, pin = over.querySelector<HTMLElement>('.rcdp')!;
  const r: Range | null = preview ?? (bar.end != null && bar.at != null ? { at: bar.at, end: bar.end } : bar.van != null ? { at: bar.van, end: Math.max(bar.van, ref.now()) } : null);
  const s = r ? spanPct(r.at, r.end, a, b) : null;
  rng.hidden = !s;
  if (s) { rng.style.left = s.left + '%'; rng.style.width = s.width + '%' }
  rng.classList.toggle('grips', !preview && bar.end != null);
  const m = !r && bar.at != null ? bar.at : null;
  pin.hidden = m == null || m < a || m > b;
  if (m != null) pin.style.left = ((m - a) / w) * 100 + '%';
}
function pin(b: typeof bar) {
  bar = b; paintBar(); paintDraft();
  $in<HTMLTextAreaElement>('form[data-cf=ref] textarea')?.focus({ preventScroll: true });
}

const roleView = roleLaneView<RefRemark>({
  items: all, pins: laneHtml, roles: () => ref ? rolesOf(ref.song) : null,
  draft: () => barRole, setDraft: r => { barRole = r; paintBar() },
  over: () => $in<HTMLElement>('.rcd'),
  time: (x, w) => { const [a, b] = win(); return a + (x / (w || 1)) * (b - a) },
  enabled: () => !!ref, duration: () => win()[1],
  moment: t => pin({ at: tenth(t) }), preview: p => { preview = p; paintDraft() }, range: p => pin({ at: p.at, end: p.end }),
});

function draw(force = false) {
  if (!box || !ref) return;
  const lane = $in<HTMLElement>('.rclw > .rcl'), [a, b] = win(), l = ref.loop();
  const key = `${ref.link}|${a}|${b}|${focus}|${l?.a}-${l?.b}|${lane?.clientWidth}|${barRole}|${all().map(r => `${r.id}.${r.replies ?? 0}.${r.role ?? ''}`).join(',')}`;
  if (lane && (force || key !== laneKey)) { laneKey = key; roleView.draw(lane); paintDraft() }
  const n = nowHtml(), slot = $in('.rf-nows');
  if (slot && n !== nowKey) { nowKey = n; slot.innerHTML = n }
}

/** A tap on a remark: a stretch repeats until a second tap stops it; a moment plays from just before it. */
function tapRemark(id: number) {
  const r = all().find(x => x.id === id);
  if (!r || !ref) return;
  focus = id;
  const x = r.anchor;
  if (isRange(x)) {
    if (looping(x)) { ref.setLoop(null); ref.pause() }
    else {
      ref.setLoop({ a: x.at, b: x.end! }); ref.seek(x.at);
      if (!ref.playing()) ref.play();
      toast(uiText('rcbar.repeating', { t: spot(x) }), 3000);
    }
  } else { ref.seek(Math.max(0, x.at - 2)); if (!ref.playing()) ref.play() }
  draw(true);
}

async function post(f: HTMLFormElement) {
  if (!ref || bar.posting) return;
  const ta = f.querySelector('textarea')!, text = ta.value, body = text.trim();
  if (!body) { ta.focus({ preventScroll: true }); return }
  const r0 = ref, song = r0.song, link = r0.link, role = barRole.trim();
  const at = bar.at ?? tenth(r0.now()), end = bar.at != null ? bar.end : undefined;
  const sent = bar;
  bar.posting = true;
  f.querySelector<HTMLButtonElement>('[type=submit]')?.setAttribute('disabled', '');
  const r = await api<{ id: number }>('POST', `/api/songs/${song}/comments`, { text: body, anchor: { kind: 'ref', link, at, ...(end != null ? { end } : {}) }, ...(role ? { role } : {}) });
  sent.posting = false;
  if (!r.ok) {
    if (bar === sent) $in('form[data-cf=ref] [type=submit]')?.removeAttribute('disabled');
    toast(r.status === 0 ? uiText('uiOpnames.geenVerbindingPlaatsenLukteNiet') : uiText('uiOpnames.plaatsenLukteNiet'), 6000, 'shake');
    return;
  }
  // Only the exact text that was sent leaves the composer; anything typed since stays.
  if (ref?.song === song && ref.link === link && bar === sent && ta.value === text) { bar = {}; barRole = ''; ta.value = ''; paintBar(); paintDraft() }
  focus = r.j.id;
  await loadRemarks(song, true);
  draw(true);
  const id = r.j.id;
  // Nothing moves (G25 §4.4): the toast says where it went; Bekijken opens its thread.
  actToast(uiText(role ? 'roleLane.posted' : 'rcbar.posted', { t: spot({ at, end }), role }), [{ label: uiText('rcbar.view'), run: () => openRemark(song, id, $in('.rcl') ?? undefined) }], 8000, 'nod');
}

/** Show (or keep) the lane and composer for the link the dock plays; null hides them. */
export function dockRef(el: HTMLElement | null, r: DockRef | null) {
  if (!el || !r) { closeDockRef(); return }
  if (!hooked) { hooked = true; onRemarks(() => draw()); onRoles(() => { if (ref) { paintBar(); draw(true) } }) }
  const same = box === el && ref?.song === r.song && ref.link === r.link && !!el.querySelector('form[data-cf=ref]');
  ref = r;
  if (same) { draw(); return }
  if (box !== el) closeDockRef();
  box = el; ref = r; laneKey = nowKey = ''; focus = 0; bar = {}; barRole = ''; preview = null; roleView.reset();
  el.hidden = false;
  el.classList.add('dk-ref');
  el.innerHTML = `<div class="rclw"><div class="rcl" role="group" aria-label="${uiAttribute('refLane.label', { src: r.label })}"></div><div class="rcd" aria-hidden="true"><span class="rgh" hidden></span><span class="rcdp" hidden></span><span class="rcdr" hidden><span class="rgrip" data-grip="at"></span><span class="rgrip" data-grip="end"></span></span></div></div>
    <div class="rf-nows" aria-live="polite"></div>
    <div class="rcfs rfs">${composerHtml()}</div>`;
  const lane = el.querySelector<HTMLElement>('.rcl')!, over = el.querySelector<HTMLElement>('.rcd')!, ghost = over.querySelector<HTMLElement>('.rgh')!;
  const time = (x: number, w: number) => { const [a, b] = win(); return a + (x / (w || 1)) * (b - a) };
  const enabled = () => !!ref;
  // A click is a moment, a drag a stretch: the same gestures as on a take (S82, lanes.ts).
  lane.onclick = e => {
    if ((e.target as HTMLElement).closest('[data-cm]') || !enabled()) return;
    const b = lane.getBoundingClientRect();
    pin({ at: tenth(time(Math.max(0, Math.min(b.width, e.clientX - b.left)), b.width)) });
  };
  bindLane(lane, over, {
    time, enabled, duration: () => win()[1],
    hover(t, x) { ghost.hidden = t == null; if (t != null && ref) { ghost.textContent = `+ ${ref.clock(t)}`; ghost.style.left = x + 'px' } },
    preview(p) { preview = p; paintDraft() },
    range(p) { pin({ at: p.at, end: p.end }) },
    grip(edge, t) {
      if (bar.at == null || bar.end == null) return;
      const p = setEdge({ at: bar.at, end: bar.end }, edge, t, win()[1]);
      bar = { at: p.at, end: p.end }; paintBar(); paintDraft();
    },
  });
  el.onclick = e => {
    const t = e.target as HTMLElement;
    const cm = t.closest<HTMLElement>('[data-cm]');
    if (cm && el.contains(cm)) { tapRemark(+cm.dataset.cm!); return }
    const open = t.closest<HTMLElement>('[data-rfopen]');
    if (open && ref) { openRemark(ref.song, +open.dataset.rfopen!, open); return }
    const a = t.closest<HTMLElement>('[data-rf]')?.dataset.rf;
    if (!a || !ref) return;
    if (a === 'cancel') { bar = {}; barRole = ''; laneKey = ''; draw(true); const ta = $in<HTMLTextAreaElement>('form[data-cf=ref] textarea'); if (ta) ta.value = ''; paintBar(); paintDraft() }
    else if (a === 'van') { bar = bar.van != null ? {} : { van: tenth(ref.now()) }; paintBar(); paintDraft() }
    else if (a === 'tot' && bar.van != null) { const p = vanTot(bar.van, ref.now(), win()[1]); pin({ at: p.at, end: p.end }) }
    else if (a === 'step' && bar.at != null && bar.end != null) {
      const b = t.closest<HTMLElement>('[data-rf]')!, edge = b.dataset.edge === 'end' ? 'end' : 'at';
      const p = nudge({ at: bar.at, end: bar.end }, edge, b.dataset.d === '-1' ? -1 : 1, win()[1]);
      bar = { at: p.at, end: p.end }; paintBar(); paintDraft();
      $in(`form[data-cf=ref] [data-rf=step][data-edge=${edge}][data-d="${b.dataset.d}"]`)?.focus({ preventScroll: true });
    }
  };
  el.oninput = e => {
    const ta = e.target as HTMLTextAreaElement;
    // The time freezes when you start typing (G25 §4.3).
    if (ta.closest('form[data-cf=ref]') && ta.value.trim() && bar.at == null && bar.van == null && ref) { bar = { at: tenth(ref.now()) }; paintBar(); paintDraft() }
  };
  el.onsubmit = e => { e.preventDefault(); void post(e.target as HTMLFormElement) };
  // The part chip: the remark is for that part, its lane opens and the draft moves there.
  el.onchange = e => { const t = e.target as HTMLElement; if (t instanceof HTMLSelectElement && t.hasAttribute('data-rfrole')) { barRole = t.value; draw(true) } };
  draw(true);
  const song = r.song;
  void loadRemarks(song).then(() => { if (ref?.song === song && box === el) draw(true) });
}

/** The playhead moved: the label follows it, an open Van grows, the line under the lane follows the remark it is in. */
export function dockRefTick() {
  if (!box || !ref) return;
  if (bar.at == null || bar.van != null) {
    const ta = $in<HTMLTextAreaElement>('form[data-cf=ref] textarea'), ph = placeholder();
    if (ta && ta.placeholder !== ph) ta.placeholder = ph;
    if (bar.van != null) paintDraft();
  }
  draw();
}

export function closeDockRef() {
  if (box) { box.hidden = true; box.classList.remove('dk-ref'); box.replaceChildren(); box.onclick = null; box.onsubmit = null; box.oninput = null; box.onchange = null }
  box = null; ref = null; laneKey = nowKey = ''; focus = 0; bar = {}; barRole = ''; preview = null; roleView.reset();
}

export const REFLANE_CSS = `
.dk-ref .rf-nows:empty{display:none}
.dk-ref .rf-now{display:flex;align-items:center;gap:6px;width:100%;min-height:36px;padding:2px 8px 2px 4px;border:1px solid var(--line);border-radius:10px;background:color-mix(in srgb,var(--acc) 8%,var(--bg));color:var(--ink);font:14px/1.3 Inter,system-ui,sans-serif;text-align:left;cursor:pointer}
.dk-ref .rf-now:hover,.dk-ref .rf-now:focus-visible{border-color:var(--acc)}
.dk-ref .rf-now b{flex:none}
.dk-ref .rf-t{flex:none;color:var(--mut);font-variant-numeric:tabular-nums}
.dk-ref .rf-b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dk-ref .rf-n{flex:none;color:var(--mut)}
`;
