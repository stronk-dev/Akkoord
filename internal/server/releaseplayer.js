// A small, isolated enhancement to native audio controls. No app bundle,
// client storage, or automatic requests (the listen report is
// releaselisten.js). Its words come from the page (data-on, data-fail,
// data-play, data-pause), in the visitor's language.
(() => {
  const follow = document.querySelector('button#follow');
  if (follow) follow.onclick = async () => {
    const on = follow.getAttribute('aria-pressed') !== 'true';
    follow.disabled = true;
    const message = document.getElementById('follow-status');
    message.textContent = '';
    try {
      const result = await fetch(follow.dataset.followPath, {
        method: 'PUT', mode: 'same-origin', redirect: 'error',
        headers: { 'X-Akkoord': '1', 'Content-Type': 'application/json' },
        body: JSON.stringify({ on }),
      });
      if (!result.ok) throw Error();
      follow.setAttribute('aria-pressed', String(on));
      follow.textContent = on ? follow.dataset.on : follow.dataset.label;
    } catch {
      message.textContent = follow.dataset.fail;
    } finally { follow.disabled = false; }
  };
  const audio = document.getElementById('player');
  const box = document.getElementById('listen');
  if (!audio || !box || !audio.canPlayType) return;
  const play = box.querySelector('button');
  const seek = box.querySelector('input');
  const time = box.querySelector('span');
  const clock = seconds => Math.floor(seconds/60) + ':' + String(Math.floor(seconds%60)).padStart(2, '0');
  function update() {
    const duration = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
    seek.disabled = !duration;
    seek.value = duration ? audio.currentTime / duration * 1000 : 0;
    seek.setAttribute('aria-valuetext', clock(audio.currentTime));
    box.style.setProperty('--pos', seek.value / 10 + '%');
    time.textContent = clock(audio.currentTime) + (duration ? ' / ' + clock(duration) : '');
    play.textContent = audio.paused ? '▶' : 'Ⅱ';
    play.setAttribute('aria-label', audio.paused ? play.dataset.play : play.dataset.pause);
  }
  play.onclick = () => {
    if (!audio.paused) { audio.pause(); return; }
    audio.play().catch(() => { box.hidden = true; audio.hidden = false; });
  };
  seek.oninput = () => { if (!seek.disabled) audio.currentTime = audio.duration * seek.value / 1000; };
  for (const event of ['timeupdate', 'loadedmetadata', 'durationchange', 'play', 'pause', 'ended']) audio.addEventListener(event, update);
  update();
  box.hidden = false;
  audio.hidden = true;
})();
