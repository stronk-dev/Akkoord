import { t as uiText, tn } from './i18n.ts';
// A take in the song page's dock with its lane and composer (G25 B3, §4.1–4.2).
// Studying needs the sheet and the audio at once: a member who picks a take
// under *Takes* hears it beside the sheet, sees the band's remarks on its lane
// (a moment as an avatar, a stretch as a bar that repeats until stopped) and
// writes one in the composer under it, without leaving the song. The take page
// stays the take's own lens (rating, A/B, Knip, the whole list), one tap away
// (*Naar de take*). The lane, composer and posting are reccomments.ts's, lent
// to the dock while it plays a take; its times are the recording's, so a remark
// lands on the same moment as one written on the take page.

import { esc, nav } from './core.ts';
import { icon } from './icons.ts';
import { useCommentHost, commentHostIs, loadComments, drawLanes, laneOverlayHtml, composerHtml, bindCommentLane, barTick, commentAction, commentSubmit, comments, compose } from './reccomments.ts';
import { toR, toV, type Line } from '../music/playline.ts';

/** What the dock (follow.ts) gives: the take's line, its clock in take time, and its loop. */
export interface DockTake {
  recording: number;
  line: Line;
  /** take time (the dock's clock), seconds */
  now(): number; seek(v: number): void; playing(): boolean; play(): void; pause(): void;
  loop(): { a: number; b: number } | null; setLoop(l: { a: number; b: number } | null): void;
  clock(t: number): string;
  /** The band song on the sheet beside it (its parts are the remarks' role lanes, G25 B8). */
  song?: number;
}

let box: HTMLElement | null = null;
let take: DockTake | null = null;
let shown = 0; // the recording whose lane is drawn
let laneKey = '';

const root = () => box ?? document.createElement('div');
const host = {
  recId: () => take?.recording ?? 0,
  song: () => take?.song ?? 0,
  // The remarks are in the recording's time; the dock's clock is the take's (pre-roll and skips taken out).
  now: () => take ? toR(take.line, take.now()) : 0,
  seek: (t: number) => { if (take) take.seek(toV(take.line, t)) },
  clock: (t: number) => take ? take.clock(t) : '',
  redraw: () => { laneKey = ''; drawLane() },
  win: () => take ? [take.line.lo, take.line.hi] as const : [0, 1] as const,
  duration: () => take?.line.hi ?? 0,
  loop: (r: { start: number; end: number } | null) => {
    if (!take) return;
    if (!r) { take.setLoop(null); take.pause(); return }
    take.setLoop({ a: toV(take.line, r.start), b: toV(take.line, r.end) });
    take.seek(toV(take.line, r.start));
    if (!take.playing()) take.play();
  },
  looping: (r: { start: number; end: number }) => {
    const l = take?.loop();
    return !!take && !!l && Math.abs(l.a - toV(take.line, r.start)) < 0.05 && Math.abs(l.b - toV(take.line, r.end)) < 0.05;
  },
  root,
  // Bekijken after posting: the whole list is on the take page.
  view: () => { if (take) nav(`/opnames/${take.recording}`) },
};

function footHtml() {
  const n = comments().filter(c => !c.parent && !c.deleted).length;
  return `<a class="small" href="/opnames/${take!.recording}" data-np="go">${icon('wave')} ${esc(uiText('uiOpnames.naarDeTake'))}</a>${n ? `<span class="small dk-lanesn">${icon('chat')} ${esc(tn('takeReach.comments', n))}</span>` : ''}`;
}

function drawLane() {
  if (!box || !take) return;
  const lane = box.querySelector<HTMLElement>('.rcl');
  const [a, b] = host.win(), key = `${shown}|${a}|${b}|${comments().length}|${lane?.clientWidth}`;
  if (lane && key !== laneKey) { laneKey = key; drawLanes(lane) }
  const foot = box.querySelector<HTMLElement>('.dk-lanesf');
  if (foot) foot.innerHTML = footHtml();
}

/** Show (or keep) the lane and composer for the dock's take; null hides them and gives the composer back. */
export function dockTake(el: HTMLElement | null, t: DockTake | null) {
  if (!el || !t) { closeDockTake(); return }
  take = t;
  // The take page takes its composer back when it opens; coming back here borrows it again.
  if (box === el && shown === t.recording && commentHostIs(host)) { drawLane(); return }
  box = el; shown = t.recording; laneKey = '';
  useCommentHost(host);
  el.hidden = false;
  el.innerHTML = `<div class="rclw"><div class="rcl" role="group" aria-label="${esc(uiText('uiOpnames.opmerkingen'))}"></div>${laneOverlayHtml().replace(' id="rCd"', '')}</div>
    <div class="rcfs">${composerHtml()}</div><p class="dk-lanesf"></p>`;
  const lane = el.querySelector<HTMLElement>('.rcl')!;
  const enabled = () => !!take && take.line.length > 0;
  const time = (x: number, w: number) => { const [a, b] = host.win(); return a + (x / (w || 1)) * (b - a) };
  // A click is a moment, a drag a stretch: the same gestures as on the take page (S82, lanes.ts).
  lane.onclick = e => {
    if ((e.target as HTMLElement).closest('[data-cm]') || !enabled()) return;
    const r = lane.getBoundingClientRect();
    compose(time(Math.max(0, Math.min(r.width, e.clientX - r.left)), r.width));
  };
  bindCommentLane(lane, enabled, time);
  el.onclick = e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-a],[data-cm]');
    if (b && el.contains(b)) void commentAction(b);
  };
  el.onsubmit = e => { e.preventDefault(); void commentSubmit(e.target as HTMLFormElement) };
  const rec = t.recording;
  drawLane();
  void loadComments(rec).then(() => { if (take?.recording === rec && box === el) { laneKey = ''; drawLane() } });
}

/** The playhead moved: the composer's label follows it, an open Van grows. */
export function dockTakeTick() { if (box && take) barTick() }

export function closeDockTake() {
  if (box) { box.hidden = true; box.replaceChildren(); box.onclick = null; box.onsubmit = null }
  if (take) useCommentHost(null);
  box = null; take = null; shown = 0; laneKey = '';
}

export const TAKEDOCK_CSS = `
.dk-lanes{display:grid;gap:4px;margin:2px 0 6px}
.dk-lanes .rcl{height:30px;margin:0}
.dk-lanes .rcf{max-width:none}
.dk-lanes .rcf textarea{min-height:40px}
.dk-lanesf{display:flex;flex-wrap:wrap;align-items:center;gap:4px 12px;margin:0}
.dk-lanesf a{display:inline-flex;align-items:center;gap:4px;min-height:36px;color:var(--sup)}
.dk-lanesf .ic{width:14px;height:14px}
.dk-lanesn{display:inline-flex;align-items:center;gap:3px;color:var(--mut)}
`;
