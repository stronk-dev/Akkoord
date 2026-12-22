// One real listen, once per person (DESIGN §7.0.5, E83). Akkoord's own
// players report a listen of a release after it has actually played 30
// seconds, or the whole release when it is shorter. Played time grows only
// while the element plays forward at its own pace: a seek, a jump, a pause,
// preloading and a stalled element add nothing. A file request on its own
// never counts (the server counts only this report).
//
// In the app every <audio> or <video> that plays a release is watched from
// the document (capture listeners): the one recording player (recplayer.ts,
// which names the release on the element for an offline copy), the release
// page's preview, a release video and any plain <audio> of a release. The
// report goes once per release per page and account; the server keeps it
// once per account, ever, and leaves out the band's own people and the
// musician on their own channel. The public page and the embed have their
// own copy of this logic (internal/server/releaselisten.js).

import { api, app, bp } from './core.ts';
import { listenClock, listenNeed, listenStep, releaseOf, type ListenClock } from './listenclock.ts';

const clocks = new Map<string, ListenClock>();

function onTime(e: Event) {
  const el = e.target;
  if (!(el instanceof HTMLMediaElement) || !app.me) return;
  const id = releaseOf(el.currentSrc || el.src, el.dataset.listenRelease, el.dataset.playUrl);
  if (!id) return;
  const key = `${app.me.account ?? app.me.id}:${id}`;
  let c = clocks.get(key);
  if (!c) clocks.set(key, c = listenClock());
  if (e.type === 'seeking' || e.type === 'emptied') { c.last = null; return }
  listenStep(c, el.currentTime, !el.paused && !el.seeking && !el.ended, el.playbackRate);
  if (!c.sent && c.heard >= listenNeed(el.duration)) {
    c.sent = true;
    // Offline (an offline copy): try again a minute later while it plays.
    void api('POST', bp(`/api/releases/${id}/listen`), undefined, true).then(r => { if (!r.ok && r.status === 0) setTimeout(() => { c.sent = false }, 60_000) });
  }
}

export function initListenCount() {
  for (const ev of ['timeupdate', 'seeking', 'emptied']) document.addEventListener(ev, onTime, true);
}
