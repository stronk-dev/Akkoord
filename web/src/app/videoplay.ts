// Shared by the session lightbox, band library, songs and musician cards.
// Progressive playback is always available without a grant. Only an actual
// play on an HLS-capable browser may switch this element to an edge.
import { fwMediaURL, nativeHLS } from './fwhls.ts';

interface Grant { via: string; hls?: string; token?: string; expires?: number }

async function grant(path: string): Promise<Grant | null> {
  const request = new AbortController();
  const timeout = setTimeout(() => request.abort(), 5000);
  try {
    const res = await fetch(path, { mode: 'same-origin', redirect: 'error', cache: 'no-store', signal: request.signal });
    return res.ok ? await res.json() : null;
  } catch { return null }
  finally { clearTimeout(timeout) }
}

export function videoPlayback(v: HTMLVideoElement, path: string, resolve = grant) {
  if (!path || !nativeHLS(v)) return;
  let mode: 'idle' | 'pending' | 'edge' | 'local' = 'idle';
  let local = '', position = 0, expires = 0, loading = false, renewing = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;
  const active = () => v.isConnected && !v.closest('dialog:not([open])');
  const clear = () => { clearTimeout(watchdog); watchdog = undefined };
  const remember = () => {
    if (!loading && Number.isFinite(v.currentTime) && (v.currentTime > 0 || !v.error)) position = v.currentTime;
  };

  function switchTo(url: string, edge: boolean) {
    const resume = loading || !v.paused || !!v.error;
    remember(); clear();
    mode = edge ? 'edge' : 'local';
    loading = resume;
    if (edge) {
      v.crossOrigin = 'anonymous';
      v.dataset.adaptive = 'true';
      wait();
    } else {
      v.removeAttribute('crossorigin');
      delete v.dataset.adaptive;
    }
    v.onloadedmetadata = () => {
      v.onloadedmetadata = null;
      loading = false;
      if (!active()) return;
      if (position) v.currentTime = position;
      if (resume) void v.play().catch(() => {});
    };
    v.src = url;
    v.load();
  }

  function fallback() {
    clear();
    if (mode === 'edge' && active()) switchTo(local, false);
  }
  function wait() {
    if (mode === 'edge' && watchdog === undefined && (loading || !v.paused)) {
      watchdog = setTimeout(fallback, 4500);
    }
  }

  // Renew only during playback. A new grant passes the same audience and
  // placement checks. A revoked or missing grant cannot revive a closed video.
  async function renew() {
    if (renewing || !active() || v.paused || v.ended || loading || expires - Date.now() > 15000) return;
    renewing = true;
    const result = await resolve(path);
    renewing = false;
    if (mode !== 'edge' || !active() || v.paused || v.ended) return;
    const url = result?.via === 'frameworks' && fwMediaURL(result.hls ?? '', result.token ?? '');
    if (!url || !result?.expires || result.expires * 1000 <= Date.now() + 15000) { fallback(); return }
    expires = result.expires * 1000;
    switchTo(url, true);
  }

  v.addEventListener('play', async () => {
    if (!active() || v.paused) return;
    if (mode === 'edge') {
      wait(); void renew();
      return;
    }
    if (mode !== 'idle') return;
    mode = 'pending';
    const result = await resolve(path);
    if (!active() || v.paused || v.ended) { mode = 'idle'; return }
    mode = 'local';
    if (result?.via !== 'frameworks' || !result.expires || result.expires * 1000 <= Date.now()) return;
    const url = fwMediaURL(result.hls ?? '', result.token ?? '');
    if (!url) return;
    expires = result.expires * 1000;
    local = v.src;
    switchTo(url, true);
  });
  // Capture before the existing one-shot 480p → normal handler. If the
  // adaptive copy fails, its error must not consume the local fallback.
  v.addEventListener('error', e => {
    if (mode !== 'edge') return;
    e.stopImmediatePropagation();
    fallback();
  }, true);
  v.addEventListener('waiting', wait);
  v.addEventListener('stalled', wait);
  v.addEventListener('playing', clear);
  v.addEventListener('pause', () => { if (!loading) clear() });
  v.addEventListener('ended', clear);
  v.addEventListener('timeupdate', () => {
    if (mode !== 'edge' || loading) return;
    if (position !== v.currentTime) clear();
    remember();
    if (expires - Date.now() <= 15000) void renew();
  });
}
