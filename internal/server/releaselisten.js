// One real listen, once per person (DESIGN §7.0.5, E83), on a public
// release page and its embed. The same rule as the app (web/src/app/
// listenclock.ts): after 30 seconds of playback moving forward, or the whole
// release when it is shorter, the page reports one listen. A signed-out
// browser reports a release once and remembers that only here, in its own
// storage; no cookie or id is sent. Seeking, pausing and preloading add
// nothing.
(() => {
  const audio = document.getElementById('player');
  const path = audio && audio.dataset.listen;
  if (!audio || !path) return;
  const mark = 'ak-listened:' + path.replace(/\/listen$/, '');
  let done = false;
  try { done = localStorage.getItem(mark) === '1'; } catch { /* storage off: once per page */ }
  let heard = 0, last = null;
  const need = () => {
    const d = audio.duration;
    return Number.isFinite(d) && d > 0 ? Math.min(30, Math.max(1, d - 1)) : 30;
  };
  const tick = event => {
    if (done) return;
    if (event.type === 'seeking' || audio.paused || audio.seeking || audio.ended) { last = null; return; }
    const t = audio.currentTime, rate = Math.max(1, audio.playbackRate || 1);
    if (last !== null && t > last && t - last <= 1.5 * rate + 0.5) heard += t - last;
    last = t;
    if (heard < need()) return;
    done = true;
    fetch(path, { method: 'POST', mode: 'same-origin', credentials: 'same-origin', redirect: 'error', headers: { 'X-Akkoord': '1' } })
      .then(r => { if (r.ok) { try { localStorage.setItem(mark, '1'); } catch { /* once per page */ } } })
      .catch(() => { /* not counted; this page does not try again */ });
  };
  for (const event of ['timeupdate', 'seeking']) audio.addEventListener(event, tick);
})();
