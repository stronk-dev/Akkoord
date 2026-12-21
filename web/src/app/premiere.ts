import { t as uiText, uiAttribute } from './i18n.ts';
import { premiereVideo } from './premierevideo.ts';
import { t } from './i18n.ts';
import { api, esc, toast } from './core.ts';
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

// The ordinary authorised players also handle regional and local fallback.
// Joining and replaying both require a gesture. A late listener can go back
// without interrupting anybody else, then catch up with another click.
export function mountPremiere(main: HTMLElement, x: Release, sent: number, refresh: () => void) {
  if (!x.premiere || !x.premiere_start || !x.server_now) return;
  if (!customElements.get('ak-premiere')) customElements.define('ak-premiere', Premiere);
  const host = main.querySelector<Premiere>('ak-premiere')!;
  const start = x.premiere_start, until = x.premiere_until || 0;
  let offset = serverOffset(sent, performance.now(), x.server_now);
  const current = () => premiereAt(start, until, performance.now() + offset);
  const video = x.video && until ? main.querySelector<HTMLVideoElement>('[data-release-video] video') : null;
  const film = video ? premiereVideo(video, () => {
    const pos = current();
    return pos.phase === 'live' ? pos.seconds : null;
  }) : undefined;
  host.innerHTML = `<div class="premiereControls">
    <strong>${uiText('uiOpnames.premiere')}</strong>
    <span class="small" data-premiere-clock></span>
    ${until ? `<button type="button" class="pri" data-join>${icon('play')} ${video ? esc(t('premfilm.join')) : 'Meeluisteren'}</button>
      ${video ? `<button type="button" class="sm" data-sound>${esc(t('relfilm.sound'))}</button>` : ''}
      <button type="button" class="sm" data-restart>${uiText('live.first')}</button>` : ''}
  </div>${until ? `<aside aria-label="${uiAttribute('uiOpnames.premierechat')}"></aside>` : ''}`;
  const time = host.querySelector<HTMLElement>('[data-premiere-clock]')!;
  let stopped = false, loading = false, next = video ? performance.now() + 10000 : 0;
  const check = async () => {
    if (loading || stopped || document.hidden) return;
    loading = true;
    const before = performance.now();
    const r = await api<Release>('GET', '/api/releases/' + x.id, undefined, true);
    loading = false;
    if (stopped) return;
    if (r.ok && r.j.server_now && r.j.premiere_start === start && (r.j.premiere_until || 0) === until) {
      offset = serverOffset(before, performance.now(), r.j.server_now);
    } else if (r.ok || [401,403,404].includes(r.status)) {
      if (!r.ok && video) {
        video.pause();
        video.removeAttribute('src');
        video.load();
      }
      refresh();
    }
  };
  const visible = () => { if (!document.hidden) void check() };
  document.addEventListener('visibilitychange', visible);
  const unmount = until ? mountBroadcastChat(host.querySelector('aside')!, x.id, false, true, 'release') : undefined;
  const draw = () => {
    const pos = current();
    if (pos.phase === 'ended') { host.remove(); return }
    if ((pos.phase === 'waiting' || video) && performance.now() >= next) {
      next = performance.now() + (video ? 10000 : 1500);
      void check();
    }
    const label = pos.phase === 'early' ? `${uiText('uiOpnames.begintOver')} ` + clock(pos.seconds)
      : pos.phase === 'waiting' ? uiText('uiOpnames.dePremiereBegintZo')
      : `${uiText('uiOpnames.nuSamen')} ` + clock(pos.seconds) + ' / ' + clock((until - start) / 1000);
    if (time.textContent !== label) time.textContent = label;
  };
  if (until) {
    host.dataset.live = '';
    const sound = (restart = false) => {
      const pos = current();
      if (pos.phase !== 'live') return;
      video?.pause();
      previewFrom(main, restart ? 0 : pos.seconds);
    };
    const startPlayer = (restart: boolean) => {
      if (!film) { sound(restart); return }
      void film.start(restart).catch(() => {
        if (!stopped) toast(t('premfilm.retry'));
      });
    };
    host.querySelector<HTMLButtonElement>('[data-join]')!.onclick = () => startPlayer(false);
    host.querySelector<HTMLButtonElement>('[data-restart]')!.onclick = () => startPlayer(true);
    const audio = host.querySelector<HTMLButtonElement>('[data-sound]');
    if (audio) audio.onclick = () => sound();
  }
  const timer = window.setInterval(draw, 500);
  host.cleanup = () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', visible);
    film?.close();
    if (video && !video.isConnected) video.pause();
    unmount?.();
  };
  draw();
}
