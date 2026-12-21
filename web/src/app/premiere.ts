import { api } from './core.ts';
import { icon } from './icons.ts';
import { clock } from './recplayer.ts';
import { previewFrom } from './preview.ts';
import { mountBroadcastChat } from './broadcastchat.ts';
import { premiereAt, serverOffset } from './premiereclock.ts';
import type { Release } from './releases.ts';

class Premiere extends HTMLElement {
  cleanup?: () => void;
  disconnectedCallback() { this.cleanup?.() }
}

// Keep the ordinary authorised release player and its single audio transport.
// Joining and replaying both require a gesture. A late listener can go back
// without interrupting anybody else, then catch up with another click.
export function mountPremiere(main: HTMLElement, x: Release, sent: number, refresh: () => void) {
  if (!x.premiere || !x.premiere_start || !x.server_now) return;
  if (!customElements.get('ak-premiere')) customElements.define('ak-premiere', Premiere);
  const host = main.querySelector<Premiere>('ak-premiere')!;
  const start = x.premiere_start, until = x.premiere_until || 0;
  let offset = serverOffset(sent, performance.now(), x.server_now);
  const current = () => premiereAt(start, until, performance.now() + offset);
  host.innerHTML = `<div class="premiereControls">
    <strong>Première</strong>
    <span class="small" data-premiere-clock></span>
    ${until ? `<button type="button" class="pri" data-join>${icon('play')} Meeluisteren</button>
      <button type="button" class="sm" data-restart>Vanaf het begin</button>` : ''}
  </div>${until ? '<aside aria-label="Premièrechat"></aside>' : ''}`;
  const time = host.querySelector<HTMLElement>('[data-premiere-clock]')!;
  let stopped = false, loading = false, next = 0;
  const check = async () => {
    if (loading || stopped || document.hidden) return;
    loading = true;
    const before = performance.now();
    const r = await api<Release>('GET', '/api/releases/' + x.id, undefined, true);
    loading = false;
    if (stopped) return;
    if (r.ok && r.j.server_now && r.j.premiere_start === start && (r.j.premiere_until || 0) === until) {
      offset = serverOffset(before, performance.now(), r.j.server_now);
    } else if (r.ok || [401,403,404].includes(r.status)) refresh();
  };
  const visible = () => { if (!document.hidden) void check() };
  document.addEventListener('visibilitychange', visible);
  const unmount = until ? mountBroadcastChat(host.querySelector('aside')!, x.id, false, true, 'release') : undefined;
  const draw = () => {
    const pos = current();
    if (pos.phase === 'ended') { host.remove(); return }
    if (pos.phase === 'waiting' && performance.now() >= next) {
      next = performance.now() + 1500;
      void check();
    }
    const label = pos.phase === 'early' ? 'Begint over ' + clock(pos.seconds)
      : pos.phase === 'waiting' ? 'De première begint zo…'
      : 'Nu samen · ' + clock(pos.seconds) + ' / ' + clock((until - start) / 1000);
    if (time.textContent !== label) time.textContent = label;
  };
  if (until) {
    host.dataset.live = '';
    host.querySelector<HTMLButtonElement>('[data-join]')!.onclick = () => {
      const pos = current();
      if (pos.phase === 'live') previewFrom(main, pos.seconds);
    };
    host.querySelector<HTMLButtonElement>('[data-restart]')!.onclick = () => previewFrom(main, 0);
  }
  const timer = window.setInterval(draw, 500);
  host.cleanup = () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visible);
    unmount?.();
  };
  draw();
}
