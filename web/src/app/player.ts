// Things that play along, behind one small interface: a local file, a band
// recording, a manual clock (playback outside Akkoord), and the embedded
// YouTube and Spotify players (AGENTS rule 5: iframe players only, for signed-in
// members, loaded when a song with such a link is played along, unless
// switched off in Instellingen; follow.ts decides, this file only plays).

import { youtubeEmbed, spotifyUri, type Media, type YoutubeHost } from '../song/media.ts';
import { correct, stemGains, type StemState } from '../music/stems.ts';
import { takeLine, type PracticeTake } from '../music/practicetake.ts';
import { toR, toV } from '../music/playline.ts';
import { videoRates } from './speed.ts';
import { youtubeVol } from '../music/volume.ts';
import { manage, mediaNode, listenCtx, listenResume, busIn, tagGain, onListen, listenVol, listenMuted } from './listen.ts';

export interface Source {
  kind: 'audio' | 'manual' | 'youtube' | 'spotify';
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
  /** Local pitch-preserving playbackRate or an iframe rate suggestion. */
  videoRates?: ReturnType<typeof videoRates>;
  setRate?(r: number): void;
  /** Stems: mute/solo/volume per part. */
  mix?: StemMix;
  /**
   * What the listening volume (listen.ts) can do here: 'full' (0–200 %, Web
   * Audio), 'capped' (YouTube: its own volume, up to 100 %), 'none' (Spotify's
   * API has no volume; a manual clock plays elsewhere). Default 'full'.
   */
  volume?: 'full' | 'capped' | 'none';
}
export interface StemMix {
  stems: StemState[];
  set(i: number, patch: Partial<StemState>): void;
  /** The gain each stem plays at now (after mute/solo). */
  gains(): number[];
}
/** Playback rate with the pitch kept (Safari still has the prefixed name). */
function rateOf(el: HTMLMediaElement, r: number) {
  el.preservesPitch = true; (el as any).webkitPreservesPitch = true;
  el.playbackRate = r;
}

// ---------- local file ----------
export function audioSource(file: File | Blob, name: string, box: HTMLElement): Source {
  const url = URL.createObjectURL(file), el = document.createElement('audio');
  el.src = url; el.preload = 'auto'; el.id = 'plAudio';
  box.replaceChildren(el);
  manage(el);
  return {
    kind: 'audio', label: name, synced: true,
    time: () => el.currentTime,
    duration: () => (Number.isFinite(el.duration) ? el.duration : null),
    playing: () => !el.paused && !el.ended,
    play() { listenResume(); el.play().catch(() => {}) },
    pause() { el.pause() },
    seek(t) { el.currentTime = Math.max(0, Math.min(t, Number.isFinite(el.duration) ? el.duration : t)) },
    destroy() { el.pause(); el.removeAttribute('src'); el.load(); URL.revokeObjectURL(url); el.remove() },
    setRate: r => rateOf(el, r),
  };
}

// ---------- a band recording ----------
export function urlSource(url: string, name: string, box: HTMLElement): Source {
  const el = document.createElement('audio');
  el.src = url; el.preload = 'auto'; el.id = 'plAudio';
  box.replaceChildren(el);
  manage(el);
  return {
    kind: 'audio', label: name, synced: true,
    time: () => el.currentTime,
    duration: () => Number.isFinite(el.duration) ? el.duration : null,
    playing: () => !el.paused && !el.ended,
    play() { listenResume(); el.play().catch(() => {}) },
    pause() { el.pause() },
    seek(t) { el.currentTime = Math.max(0, Math.min(t, Number.isFinite(el.duration) ? el.duration : t)) },
    destroy() { el.pause(); el.removeAttribute('src'); el.load(); el.remove() },
    setRate: r => rateOf(el, r),
  };
}

/** The original and all its generated files share one timeline. Only this
 * adapter sees file time. The transport, mixer, lyrics, section loops and
 * lock screen all see chapter time with the band's skips removed. */
export function chapterSource(raw: Source, clock: HTMLAudioElement, take: PracticeTake,
  repeat: () => { a: number; b: number } | null): Source {
  const l = takeLine(take);
  let alive = true, timer = 0;
  const time = () => toV(l, raw.time());
  const seek = (t: number) => raw.seek(toR(l, t));
  // Schedule the next cut on the media clock. timeupdate alone is coarse,
  // and a background tab may throttle UI timers. Re-arm on seeks and rate
  // changes, and use media events as a second way to enforce the bounds.
  const check = () => {
    clearTimeout(timer);
    if (!alive || clock.seeking || !clock.readyState) return;
    const at = raw.time(), loop = repeat();
    if (at < l.lo - 0.001) { seek(0); return }
    if (loop && (raw.playing() || clock.ended) && time() >= loop.b - 0.001) {
      const ended = clock.ended;
      seek(loop.a);
      if (ended) raw.play();
      return;
    }
    if (at >= l.hi - 0.001) {
      raw.pause();
      if (at > l.hi + 0.001) seek(l.length);
      return;
    }
    const gap = l.gaps.find(g => g.end > at + 0.001);
    if (gap && at >= gap.start) { raw.seek(gap.end); return }
    if (raw.playing()) {
      const edge = Math.min(gap?.start ?? l.hi, loop ? toR(l, loop.b) : l.hi);
      timer = window.setTimeout(check, Math.max(8, (edge - at) * 1000 / clock.playbackRate));
    }
  };
  const events = ['loadedmetadata','playing','timeupdate','seeked','ratechange','ended'];
  for (const e of events) clock.addEventListener(e, check);
  seek(0);
  return {
    ...raw, time, seek, duration: () => l.length,
    play() {
      if (time() >= l.length - 0.001 || clock.ended) seek(repeat()?.a ?? 0);
      raw.play();
    },
    destroy() {
      alive = false; clearTimeout(timer);
      for (const e of events) clock.removeEventListener(e, check);
      raw.destroy();
    },
  };
}

// ---------- stems: one <audio> per part on a shared clock ----------
/**
 * Stems of a song (docs/TRACKS.md) played together. The first element is the
 * clock; the others follow it (music/stems.ts correct: rate nudges for small
 * drift, a seek for large). Play, pause, seek and rate go to all. Each stem
 * plays through its own Web Audio GainNode (mute, solo and its slider) into the
 * listening volume's master gain (listen.ts), so the sliders work on iOS too
 * (which ignores an element's volume). Without Web Audio: the elements' volume
 * and muted flag, as before.
 */
export function stemsSource(stems: { url: string; label: string }[], name: string, box: HTMLElement,
  recording?: { output: AudioNode; fail: () => void }): Source {
  let alive = true;
  const fail = () => { if (alive) recording?.fail() };
  const playStem = (el: HTMLAudioElement) => el.play().catch(e => { if (e.name !== 'AbortError') fail() });
  const els = stems.map((s, i) => {
    const el = document.createElement('audio');
    el.src = s.url; el.preload = 'auto'; el.className = recording ? 'rp-stem' : 'pl-stem'; el.dataset.stem = s.label;
    if (i === 0) el.id = recording ? 'recAudio' : 'plAudio';
    if (recording) el.addEventListener('error', fail);
    rateOf(el, 1);
    return el;
  });
  box.replaceChildren(...els);
  const [m, ...rest] = els;
  let rate = 1;
  const state: StemState[] = stems.map(s => ({ label: s.label, mute: false, solo: false, vol: 1 }));
  // element → its MediaElementSource → a GainNode per stem → the master gain
  const c = listenCtx(), out = recording?.output ?? busIn();
  const gains = els.map(el => {
    const n = c && out ? mediaNode(el) : null;
    if (!c || !out || !n) { if (recording) queueMicrotask(fail); el.dataset.listen = 'own'; return null } // its volume is the mixer's (listen.ts leaves it alone)
    const g = c.createGain();
    n.disconnect(); n.connect(g).connect(out);
    tagGain(el, g);
    return g;
  });
  const apply = () => stemGains(state).forEach((g, i) => {
    const gn = gains[i];
    if (gn && c) { gn.gain.setTargetAtTime(g, c.currentTime, 0.01); els[i].muted = false }
    else { els[i].volume = g; els[i].muted = g === 0 }
  });
  const follow = () => {
    if (!alive) return;
    for (const f of rest) {
      if (m.paused !== f.paused) { if (m.paused) f.pause(); else { f.currentTime = m.currentTime; playStem(f) } }
      if (m.paused) { if (Math.abs(f.currentTime - m.currentTime) > 0.01) f.currentTime = m.currentTime; continue }
      const c = correct(m.currentTime, f.currentTime, rate);
      if (c.seek !== null) f.currentTime = c.seek;
      if (Math.abs(f.playbackRate - c.rate) > 1e-4) rateOf(f, c.rate);
    }
  };
  m.addEventListener('play', follow); m.addEventListener('pause', follow);
  m.addEventListener('seeked', () => { for (const f of rest) f.currentTime = m.currentTime });
  m.addEventListener('ended', () => { for (const f of rest) f.pause() });
  const timer = window.setInterval(follow, 200);
  apply();
  return {
    kind: 'audio', label: name, synced: true,
    time: () => m.currentTime,
    duration: () => { const d = els.map(e => e.duration).filter(Number.isFinite); return d.length ? Math.max(...d) : null },
    playing: () => !m.paused && !m.ended,
    play() { listenResume(); for (const e of els) playStem(e) },
    pause() { for (const e of els) e.pause() },
    seek(t) { const d = Number.isFinite(m.duration) ? m.duration : t; for (const e of els) e.currentTime = Math.max(0, Math.min(t, d)) },
    destroy() { alive = false; clearInterval(timer); for (const g of gains) g?.disconnect(); for (const e of els) { e.pause(); e.removeAttribute('src'); e.load(); e.remove() } },
    setRate(r) { rate = r; for (const e of els) rateOf(e, r) },
    mix: {
      stems: state,
      set(i, patch) { if (state[i]) { Object.assign(state[i], patch); apply() } },
      gains: () => stemGains(state),
    },
  };
}

// ---------- manual clock (when a player gives no position) ----------
export function manualClock(label: string): Source {
  let base = 0, since = 0, on = false;
  const now = () => performance.now() / 1000;
  return {
    kind: 'manual', label, synced: false, volume: 'none',
    time: () => (on ? base + now() - since : base),
    duration: () => null,
    playing: () => on,
    play() { if (!on) { since = now(); on = true } },
    pause() { if (on) { base += now() - since; on = false } },
    seek(t) { base = Math.max(0, t); since = now() },
    destroy() { on = false },
  };
}

// ---------- embedded players (YouTube IFrame API, Spotify iFrame API) ----------
/** Why an embed cannot play here: shown to the user with "Openen in nieuw tabblad". */
export type EmbedProblem = { fatal: boolean; msg: string };

const loading = new Map<string, Promise<void>>();
/** Load a provider's API script once; rejects on a load error or after ms (offline, blocked). */
function script(src: string, ready: (done: () => void) => void, ms = 10000): Promise<void> {
  if (!loading.has(src)) {
    loading.set(src, new Promise<void>((res, rej) => {
      const fail = (e: Error) => { clearTimeout(t); loading.delete(src); s.remove(); rej(e) };
      const t = setTimeout(() => fail(new Error('timeout')), ms);
      ready(() => { clearTimeout(t); res() });
      const s = document.createElement('script');
      s.src = src; s.async = true; s.onerror = () => fail(new Error('load'));
      document.head.append(s);
    }));
  }
  return loading.get(src)!;
}
const timeout = <T>(p: Promise<T>, ms: number) => Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

/** YouTube's onError codes (IFrame API reference), in plain Dutch. */
export function youtubeProblem(code: number): string {
  switch (code) {
    case 101: case 150: return 'De eigenaar van deze video staat afspelen buiten YouTube niet toe.';
    case 100: return 'Deze video bestaat niet meer of is privé.';
    case 2: return 'Deze link wijst niet naar een geldige video.';
    case 5: return 'Deze video speelt niet in de browserspeler.';
    case 153: return 'YouTube weigert de speler hier (geen herkomst meegestuurd).';
    default: return `YouTube kan deze video hier niet spelen (fout ${code}).`;
  }
}

/**
 * YouTube via its embed and the IFrame API on that iframe. The embed loads from
 * youtube-nocookie.com, or youtube.com when the member chose it (host). The
 * request carries the video id, the start time and this page's origin (the
 * API's `origin` parameter; the referrer is the origin only). Rejects when the
 * API or player does not load.
 */
export async function youtubeSource(m: Extract<Media, { kind: 'youtube' }>, label: string, box: HTMLElement, problem: (p: EmbedProblem) => void, host: YoutubeHost = 'nocookie'): Promise<Source> {
  const w = window as any;
  const f = document.createElement('iframe');
  f.src = youtubeEmbed(m.id, location.origin, m.start, host);
  f.allow = 'autoplay; encrypted-media; picture-in-picture';
  // The app sends no referrer (Referrer-Policy: no-referrer); YouTube refuses an embed without one (error 153).
  f.referrerPolicy = 'strict-origin-when-cross-origin';
  f.title = label; f.className = 'pl-yt';
  box.replaceChildren(f);
  try {
    await script('https://www.youtube.com/iframe_api', done => {
      if (w.YT?.Player) { done(); return }
      const prev = w.onYouTubeIframeAPIReady;
      w.onYouTubeIframeAPIReady = () => { prev?.(); done() };
    });
    let p: any, state = -1;
    const speeds = videoRates(() => p);
    await timeout(new Promise<void>(res => {
      p = new w.YT.Player(f, { events: {
        onReady: () => res(),
        onStateChange: (e: any) => { state = e.data; speeds.changed() },
        onPlaybackRateChange: (e: any) => speeds.changed(e.data),
        onError: (e: any) => problem({ fatal: true, msg: youtubeProblem(+e.data) }),
        onAutoplayBlocked: () => problem({ fatal: false, msg: 'De browser hield het starten tegen: druk in de speler zelf op afspelen.' }),
      } });
    }), 12000);
    speeds.changed();
    // The listening volume, through the player's own volume (0..100: YouTube cannot boost).
    const vol = () => { try { const y = youtubeVol(listenVol(), listenMuted()); p.setVolume?.(y.volume); if (y.mute) p.mute?.(); else p.unMute?.() } catch { /* gone */ } };
    vol();
    const off = onListen(vol);
    return {
      kind: 'youtube', label, synced: true, volume: 'capped',
      videoRates: speeds, setRate: speeds.request,
      time: () => p.getCurrentTime?.() ?? 0,
      duration: () => p.getDuration?.() || null,
      playing: () => (p.getPlayerState?.() ?? state) === 1,
      play() { p.playVideo() },
      pause() { p.pauseVideo() },
      seek(t) { p.seekTo(Math.max(0, t), true) },
      destroy() { speeds.listen(() => {}); off(); try { p.destroy() } catch { /* gone */ } f.remove() },
    };
  } catch (e) { f.remove(); throw e }
}

/**
 * Spotify via its iFrame API: createController(element, {uri, width, height}),
 * the controller's play/resume/pause/seek(seconds)/destroy, and playback_update
 * ({isPaused, isBuffering, position, duration} in ms) for the clock. Without a
 * Spotify login in this browser the embed plays a 30 s preview: reported.
 */
export async function spotifySource(m: Extract<Media, { kind: 'spotify' }>, label: string, box: HTMLElement, problem: (p: EmbedProblem) => void): Promise<Source> {
  const w = window as any, el = document.createElement('div');
  box.replaceChildren(el);
  let api: any;
  try {
    await script('https://open.spotify.com/embed/iframe-api/v1', done => {
      if (w.akSpotifyApi) { done(); return }
      const prev = w.onSpotifyIframeApiReady;
      w.onSpotifyIframeApiReady = (a: any) => { w.akSpotifyApi = a; prev?.(a); done() };
    });
    api = w.akSpotifyApi;
    if (!api) throw new Error('no api');
    let ctl: any, pos = 0, dur: number | null = null, paused = true, at = performance.now(), started = false, warned = false;
    await timeout(new Promise<void>(res => api.createController(el, { uri: spotifyUri(m), width: '100%', height: 80 }, (c: any) => {
      ctl = c;
      c.addListener('ready', () => res());
      setTimeout(res, 4000); // the controller exists; some embeds report 'ready' late or not at all
      c.addListener('playback_update', (e: any) => {
        const d = e?.data ?? {};
        pos = (d.position ?? 0) / 1000; at = performance.now();
        if (d.duration) dur = d.duration / 1000;
        paused = !!d.isPaused || !!d.isBuffering;
        if (!paused) started = true;
        // A logged-out embed plays 30 s previews (a track's real length is longer).
        if (!warned && m.type === 'track' && dur && dur > 28 && dur <= 31) {
          warned = true;
          problem({ fatal: false, msg: 'Spotify speelt hier alleen een fragment van 30 seconden. Hele nummers spelen alleen in een browser op de computer waarin je bent aangemeld bij Spotify Premium. Meld je aan in de speler, of open het nummer in een nieuw tabblad.' });
        }
      });
    })), 12000);
    return {
      kind: 'spotify', label, synced: true, volume: 'none', // the iFrame API has no volume
      time: () => (paused ? pos : pos + (performance.now() - at) / 1000),
      duration: () => dur,
      playing: () => !paused,
      play() { started ? ctl.resume() : ctl.play(); started = true },
      pause() { ctl.pause() },
      seek(t) { const s = Math.max(0, Math.round(t)); ctl.seek(s); pos = s; at = performance.now() },
      destroy() { try { ctl.destroy() } catch { /* gone */ } },
    };
  } catch (e) { box.replaceChildren(); throw e }
}
