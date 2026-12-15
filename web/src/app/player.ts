// Things that play a recording, behind one small interface: a local audio
// file (object URL, nothing uploaded), YouTube (youtube-nocookie.com embed with
// the IFrame API) and Spotify (embed with its iFrame API). Nothing from a third
// party loads until the user asks for that player.

import { youtubeEmbed, spotifyUri, spotifyEmbed, type Media } from '../song/media.ts';

export interface Source {
  kind: 'audio' | 'youtube' | 'spotify' | 'manual';
  label: string;
  /** False when the position is only our own guess (manual sync). */
  synced: boolean;
  time(): number;
  duration(): number | null;
  playing(): boolean;
  play(): void;
  pause(): void;
  seek(t: number): void;
  destroy(): void;
}

// ---------- local file ----------
export function audioSource(file: File | Blob, name: string, box: HTMLElement): Source {
  const url = URL.createObjectURL(file), el = document.createElement('audio');
  el.src = url; el.preload = 'auto'; el.id = 'plAudio';
  box.replaceChildren(el);
  return {
    kind: 'audio', label: name, synced: true,
    time: () => el.currentTime,
    duration: () => (Number.isFinite(el.duration) ? el.duration : null),
    playing: () => !el.paused && !el.ended,
    play() { el.play().catch(() => {}) },
    pause() { el.pause() },
    seek(t) { el.currentTime = Math.max(0, Math.min(t, Number.isFinite(el.duration) ? el.duration : t)) },
    destroy() { el.pause(); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); el.remove() },
  };
}

// ---------- a band recording (the song's reference take) ----------
/** A recording streamed from the server; start/end: only that span of it (a song inside a longer recording), with time counted from start. */
export function urlSource(url: string, name: string, box: HTMLElement, start = 0, end: number | null = null): Source {
  const el = document.createElement('audio');
  el.src = url; el.preload = 'auto'; el.id = 'plAudio';
  box.replaceChildren(el);
  let first = true;
  el.addEventListener('loadedmetadata', () => { if (first && start) el.currentTime = start; first = false });
  el.addEventListener('timeupdate', () => { if (end !== null && el.currentTime >= end) el.pause() });
  const dur = () => Number.isFinite(el.duration) ? (end ?? el.duration) - start : null;
  return {
    kind: 'audio', label: name, synced: true,
    time: () => Math.max(0, el.currentTime - start),
    duration: dur,
    playing: () => !el.paused && !el.ended,
    play() { el.play().catch(() => {}) },
    pause() { el.pause() },
    seek(t) { const d = dur(); el.currentTime = start + Math.max(0, d === null ? t : Math.min(t, d)) },
    destroy() { el.pause(); el.removeAttribute('src'); el.load(); el.remove() },
  };
}

// ---------- manual clock (when a player gives no position) ----------
export function manualClock(label: string): Source {
  let base = 0, since = 0, on = false;
  const now = () => performance.now() / 1000;
  return {
    kind: 'manual', label, synced: false,
    time: () => (on ? base + now() - since : base),
    duration: () => null,
    playing: () => on,
    play() { if (!on) { since = now(); on = true } },
    pause() { if (on) { base += now() - since; on = false } },
    seek(t) { base = Math.max(0, t); since = now() },
    destroy() { on = false },
  };
}

// ---------- third-party scripts, loaded once and only on demand ----------
const loading = new Map<string, Promise<void>>();
function script(src: string, ready: (done: () => void) => void, ms = 12000): Promise<void> {
  if (!loading.has(src)) {
    loading.set(src, new Promise<void>((res, rej) => {
      const t = setTimeout(() => rej(new Error('timeout')), ms);
      ready(() => { clearTimeout(t); res() });
      const s = document.createElement('script');
      s.src = src; s.async = true; s.onerror = () => { clearTimeout(t); loading.delete(src); rej(new Error('load')) };
      document.head.append(s);
    }));
  }
  return loading.get(src)!;
}

// ---------- YouTube ----------
export async function youtubeSource(m: Extract<Media, { kind: 'youtube' }>, label: string, box: HTMLElement): Promise<Source> {
  const w = window as any;
  const f = document.createElement('iframe');
  f.src = youtubeEmbed(m.id, location.origin, m.start);
  f.allow = 'autoplay; encrypted-media; picture-in-picture';
  f.referrerPolicy = 'strict-origin-when-cross-origin'; // YouTube refuses to play embeds without a referrer
  f.title = label; f.className = 'pl-yt';
  box.replaceChildren(f);
  await script('https://www.youtube.com/iframe_api', done => {
    const prev = w.onYouTubeIframeAPIReady;
    w.onYouTubeIframeAPIReady = () => { prev?.(); done() };
    if (w.YT?.Player) done();
  });
  let p: any;
  await new Promise<void>(res => { p = new w.YT.Player(f, { events: { onReady: () => res() } }) });
  return {
    kind: 'youtube', label, synced: true,
    time: () => p.getCurrentTime?.() ?? 0,
    duration: () => p.getDuration?.() || null,
    playing: () => p.getPlayerState?.() === 1,
    play() { p.playVideo() },
    pause() { p.pauseVideo() },
    seek(t) { p.seekTo(Math.max(0, t), true) },
    destroy() { try { p.destroy() } catch { /* gone */ } f.remove() },
  };
}

// ---------- Spotify ----------
// The embed reports its position through the iFrame API; if that does not
// load, the plain embed plays and the transport keeps its own (manual) clock.
export async function spotifySource(m: Extract<Media, { kind: 'spotify' }>, label: string, box: HTMLElement): Promise<Source> {
  const w = window as any, el = document.createElement('div');
  box.replaceChildren(el);
  let api: any;
  try {
    await script('https://open.spotify.com/embed/iframe-api/v1', done => {
      const prev = w.onSpotifyIframeApiReady;
      w.onSpotifyIframeApiReady = (a: any) => { api = a; w.akSpotifyApi = a; prev?.(a); done() };
      if (w.akSpotifyApi) { api = w.akSpotifyApi; done() }
    });
    api ??= w.akSpotifyApi;
  } catch { api = null }
  if (!api) {
    const f = document.createElement('iframe');
    f.src = spotifyEmbed(m); f.allow = 'autoplay; clipboard-write; encrypted-media'; f.className = 'pl-sp'; f.title = label;
    box.replaceChildren(f);
    return { ...manualClock(label + ' (handmatig)'), destroy() { f.remove() } };
  }
  let ctl: any, pos = 0, dur: number | null = null, paused = true, at = performance.now();
  await new Promise<void>(res => api.createController(el, { uri: spotifyUri(m), width: '100%', height: 80 }, (c: any) => {
    ctl = c;
    c.addListener('playback_update', (e: any) => {
      pos = (e.data.position ?? 0) / 1000; dur = e.data.duration ? e.data.duration / 1000 : dur;
      paused = !!e.data.isPaused || !!e.data.isBuffering; at = performance.now();
    });
    res();
  }));
  return {
    kind: 'spotify', label, synced: true,
    time: () => (paused ? pos : pos + (performance.now() - at) / 1000),
    duration: () => dur,
    playing: () => !paused,
    play() { ctl.resume() },
    pause() { ctl.pause() },
    seek(t) { ctl.seek(Math.max(0, t)); pos = t; at = performance.now() },
    destroy() { try { ctl.destroy() } catch { /* gone */ } box.replaceChildren() },
  };
}
