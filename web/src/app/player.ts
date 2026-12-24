import { t as uiText } from './i18n.ts';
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
import { previewNote, thisBrowser } from './embedhint.ts';
import { youtubeVol, youtubeOwn } from '../music/volume.ts';
import { manage, mediaNode, listenCtx, listenResume, busIn, tagGain, onListen, listenVol, listenMuted, setListenVol, setListenMuted } from './listen.ts';
import { api, bp, esc } from './core.ts';
import { Interp, lostOutput, reasonOf, stopsWhole, sdkReason, viaLine, deviceKind, orderDevices, keepPick, type Reason, type SpDevice, type DeviceKind } from './spotifyplay.ts';
import { icon } from './icons.ts';
import { spotifyDockHtml, spotifyMeta } from './spotifybrand.ts';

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
  /** A local listener can wait for an external pause before joining. */
  pauseForJoin?(): Promise<boolean>;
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
  /** Whole Spotify songs: how it plays ("Speelt via Spotify in deze browser"). */
  via?(): string;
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
  repeat: () => { a: number; b: number } | null, onEnd?: () => void): Source {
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
      const advance = !loop && (raw.playing() || clock.ended);
      raw.pause();
      if (at > l.hi + 0.001) seek(l.length);
      if (advance) onEnd?.();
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
export type EmbedProblem = { fatal: boolean; msg: string; preview?: boolean };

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
    case 101: case 150: return uiText('uiOpnames.deEigenaarVanDezeVideo');
    case 100: return uiText('uiOpnames.dezeVideoBestaatNietMeer');
    case 2: return uiText('uiOpnames.dezeLinkWijstNietNaar');
    case 5: return uiText('uiOpnames.dezeVideoSpeeltNietIn');
    case 153: return uiText('uiOpnames.youtubeWeigertDeSpelerHier');
    default: return `${uiText('uiOpnames.youtubeKanDezeVideoHier')} ${code}).`;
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
        onAutoplayBlocked: () => problem({ fatal: false, msg: uiText('uiOpnames.deBrowserHieldHetStarten') }),
      } });
    }), 12000);
    speeds.changed();
    // The listening volume, through the player's own volume (0..100: YouTube cannot boost).
    // YouTube's own control (the speaker at its top right) changes the same volume: read back
    // from the API's state (getVolume/isMuted, kept current by the frame; nothing is sent), a
    // change there becomes the listening volume, so the dock's control shows it and the next
    // video starts there instead of undoing it. Only a change in what YouTube reports counts
    // (a player that ignores setVolume, as on iOS, never resets the listening volume), not
    // while our own push is on its way to the frame (a moment; the grace ends once it arrives),
    // and what came from YouTube is never pushed back to it.
    let sent = { volume: -1, mute: false }, grace = 0, readT = 0, seen: { v: number; m: boolean } | null = null, adopting = false;
    const vol = () => {
      try {
        const y = youtubeVol(listenVol(), listenMuted());
        sent = y;
        if (adopting) return; // the change came from YouTube: never pushed back while the member drags there
        grace = performance.now() + 1500;
        p.setVolume?.(y.volume); if (y.mute) p.mute?.(); else p.unMute?.();
      } catch { /* gone */ }
    };
    const readBack = () => {
      try {
        const v = p.getVolume?.(), m = p.isMuted?.();
        if (typeof v !== 'number' || typeof m !== 'boolean') return;
        const now = { v: Math.round(v), m }, was = seen;
        seen = now;
        if (now.v === sent.volume && now.m === sent.mute) { grace = 0; return }
        if (!was || (was.v === now.v && was.m === now.m) || performance.now() < grace) return;
        const own = youtubeOwn(now.v, now.m, listenVol());
        adopting = true;
        try { if (own.volume !== listenVol()) setListenVol(own.volume); setListenMuted(own.mute) } finally { adopting = false }
        sent = { volume: now.v, mute: now.m };
      } catch { /* gone */ }
    };
    vol();
    const off = onListen(vol);
    readT = window.setInterval(readBack, 400);
    return {
      kind: 'youtube', label, synced: true, volume: 'capped',
      videoRates: speeds, setRate: speeds.request,
      time: () => p.getCurrentTime?.() ?? 0,
      duration: () => p.getDuration?.() || null,
      playing: () => (p.getPlayerState?.() ?? state) === 1,
      play() { p.playVideo() },
      pause() { p.pauseVideo() },
      seek(t) { p.seekTo(Math.max(0, t), true) },
      destroy() { speeds.listen(() => {}); off(); clearInterval(readT); try { p.destroy() } catch { /* gone */ } f.remove() },
    };
  } catch (e) { f.remove(); throw e }
}

/**
 * Spotify via its iFrame API: createController(element, {uri, width, height}),
 * the controller's play/resume/pause/seek(seconds)/destroy, and playback_update
 * ({isPaused, isBuffering, position, duration} in ms) for the clock. Without a
 * Spotify login in this browser, or with Spotify's cookies blocked there, the
 * embed plays a 30 s preview: reported, with a hint for this browser.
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
          problem({ fatal: false, msg: previewNote(thisBrowser()), preview: true });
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

// ---------- whole Spotify songs through the member's own account ----------
// (band leader's decision, 19 Dec 2026; DESIGN §7.0c; spotifyplay.ts decides
// which way). Both ways send Spotify only the track id, positions and a
// device id; the server checks the track is in one of the band's songs.

/** A whole-song way stopped for good: the dock moves on to the next one. */
export type SpotifyStop = (reason: Reason) => void;

const playerCall = (cmd: string, body: Record<string, unknown>) => api('PUT', bp('/api/spotify/player/' + cmd), body, true);

/** Where the SDK loads from (tests point it at a stand-in). */
export const SPOTIFY_SDK = 'https://sdk.scdn.co/spotify-player.js';

/**
 * The Web Playback SDK: this page becomes a Spotify Connect device named
 * "Akkoord". It asks for an access token when it needs one; the server hands
 * this member's own (GET /api/spotify/play/token). The first play starts the
 * track on this device through the server; then the SDK's own pause, resume
 * and seek, and its player_state_changed events for the clock. Rejects with
 * a Reason when it does not get ready.
 */
export async function spotifySdkSource(track: string, label: string, box: HTMLElement, problem: (p: EmbedProblem) => void, stop: SpotifyStop): Promise<Source> {
  const w = window as any;
  try {
    await script(SPOTIFY_SDK, done => {
      if (w.Spotify?.Player) { done(); return }
      const prev = w.onSpotifyWebPlaybackSDKReady;
      w.onSpotifyWebPlaybackSDKReady = () => { prev?.(); done() };
    });
  } catch { throw 'sdk' as Reason }
  let device = '', started = false, alive = true, ready = false;
  let fail: (r: Reason) => void = () => {};
  const clock = new Interp(() => performance.now());
  let dur: number | null = null;
  const player = new w.Spotify.Player({
    name: 'Akkoord', volume: 1,
    getOAuthToken: async (cb: (t: string) => void) => {
      const r = await api<{ access_token: string }>('GET', bp('/api/spotify/play/token'), undefined, true);
      if (r.ok && r.j.access_token) cb(r.j.access_token); else quit(reasonOf(r.j, r.status));
    },
  });
  box.innerHTML = spotifyDockHtml(track, 'sdk', viaLine('sdk'));
  const meta = (t: string) => { const e = box.querySelector('[data-sp-meta]'); if (e && e.textContent !== t) e.textContent = t };
  const quit = (r: Reason) => { if (!alive) return; if (ready) stop(r); else fail(r) };
  for (const ev of ['initialization_error', 'authentication_error', 'account_error']) player.addListener(ev, () => quit(sdkReason(ev)));
  player.addListener('playback_error', () => problem({ fatal: false, msg: uiText('uiOpnames.spotifyKonDitNummerHier') }));
  player.addListener('player_state_changed', (st: any) => {
    if (!st || !alive) return;
    const cur = st.track_window?.current_track;
    if (cur?.id && cur.id !== track) { meta(''); clock.set(clock.time(), false, 0); return } // something else plays there now
    if (cur?.id) meta(spotifyMeta(cur.name, (cur.artists || []).map((a: any) => a?.name))); // Spotify's attribution, live only
    if (st.duration) dur = st.duration / 1000;
    clock.poll(st.position / 1000, !st.paused && !st.loading, performance.now());
  });
  player.addListener('not_ready', () => { if (alive) problem({ fatal: false, msg: uiText('uiOpnames.deSpotifySpelerInDeze') }) });
  try {
    device = await timeout(new Promise<string>((res, rej) => {
      fail = r => rej(r);
      player.addListener('ready', (e: any) => res(e.device_id));
      Promise.resolve(player.connect()).then((ok: boolean) => { if (!ok) rej('sdk') }, () => rej('sdk'));
    }), 12000);
  } catch (e) {
    alive = false; try { player.disconnect() } catch { /* gone */ }
    box.replaceChildren();
    throw (typeof e === 'string' ? e : 'sdk') as Reason;
  }
  ready = true;
  const vol = () => { try { const y = youtubeVol(listenVol(), listenMuted()); player.setVolume?.(y.mute ? 0 : y.volume / 100) } catch { /* gone */ } };
  vol();
  const off = onListen(vol);
  const command = async (cmd: string, body: Record<string, unknown>) => {
    const r = await playerCall(cmd, { ...body, device_id: device });
    if (!r.ok && alive) {
      const why = reasonOf(r.j, r.status);
      if (stopsWhole(why)) stop(why);
      else problem({ fatal: false, msg: uiText('uiOpnames.spotifyReageertNuNietProbeer') });
      clock.set(clock.time(), false, 0);
    }
  };
  return {
    kind: 'spotify', label, synced: true, volume: 'capped',
    via: () => viaLine('sdk'),
    time: () => clock.time(),
    duration: () => dur,
    playing: () => clock.playing,
    play() {
      try { player.activateElement?.() } catch { /* older SDK */ } // inside the tap: lets the browser play sound
      const at = clock.time();
      clock.set(at, true);
      if (!started) { started = true; void command('play', { track, position_ms: Math.round(at * 1000) }) }
      else Promise.resolve(player.resume()).catch(() => {});
    },
    pause() { clock.set(clock.time(), false); Promise.resolve(player.pause()).catch(() => {}) },
    async pauseForJoin(){
      try{await player.pause()}catch{return false}
      if(!alive)return false;
      clock.set(clock.time(),false,0);
      return true;
    },
    seek(t) {
      const s = Math.max(0, t);
      clock.set(s, clock.playing);
      if (started) Promise.resolve(player.seek(Math.round(s * 1000))).catch(() => {});
    },
    destroy() { alive = false; off(); try { player.pause(); player.disconnect() } catch { /* gone */ } box.replaceChildren() },
  };
}

/**
 * The member's pick of a Spotify device, for this page only: never stored
 * (rule 5). The next song in Meespelen or a set run plays there too, until
 * Spotify plays somewhere else or the device is gone.
 */
let picked: { id: string; name: string } | null = null;
const kindLabel = (k: DeviceKind) => ({ computer: uiText('spDevices.computer'), smartphone: uiText('spDevices.smartphone'), tablet: uiText('spDevices.tablet'),
  speaker: uiText('spDevices.speaker'), tv: uiText('spDevices.tv'), other: uiText('spDevices.other') })[k];

/**
 * Spotify Connect remote control: the member's own Spotify app (phone,
 * computer, speaker) plays; the server starts, pauses and seeks it. While it
 * plays, the position is asked about once a second and the clock runs on in
 * between. Apparaat kiezen lists the member's open Spotify apps live
 * (GET /api/spotify/player/devices) and plays on, or moves playback to, the
 * one picked. No active device at play: the list opens by itself; with no
 * Spotify open at all the member is told and can open Spotify, then press
 * play again. Nothing is asked before the member acts.
 */
export function spotifyConnectSource(track: string, label: string, box: HTMLElement, problem: (p: EmbedProblem & { open?: string }) => void, stop: SpotifyStop, leading:()=>boolean): Source {
  const clock = new Interp(() => performance.now());
  let started = false, alive = true, timer = 0, dur: number | null = null, device = picked?.name ?? '';
  let pickerOpen = false, playAfterPick = false, listed = 0, settling = 0;
  const show = () => {
    box.innerHTML = `<div class="sp-line">${spotifyDockHtml(track, 'connect', viaLine('connect', device))}`
      + ` <button type="button" class="sm" data-a="sp-devs" aria-expanded="${pickerOpen}" aria-controls="spDevs">${icon('device')} ${uiText('spDevices.pick')}</button></div>`
      + `<div id="spDevs" class="sp-devs" role="group" aria-label="${esc(uiText('spDevices.title'))}"${pickerOpen ? '' : ' hidden'}></div>`;
    box.querySelector<HTMLButtonElement>('[data-a=sp-devs]')!.onclick = () => { if (pickerOpen) closePicker(); else void openPicker(false) };
  };
  /** Spotify's attribution for the playing track (spotifybrand.ts), live only. */
  const meta = (t: string) => { const e = box.querySelector('[data-sp-meta]'); if (e && e.textContent !== t) e.textContent = t };
  /** Rename the device in the line without touching an open list. */
  const relabel = () => { const v = box.querySelector<HTMLElement>('[data-sp-via]'); if (v) v.textContent = viaLine('connect', device); else show() };
  const pane = () => box.querySelector<HTMLElement>('#spDevs');
  const closePicker = () => { pickerOpen = false; playAfterPick = false; show() };
  /** List the member's open Spotify apps, live. `auto`: play failed for want of a device. */
  const openPicker = async (auto: boolean) => {
    const ask = ++listed;
    pickerOpen = true; playAfterPick = auto; show();
    const el = pane()!;
    el.innerHTML = `<p class="small" data-sp-devs-state="loading">${uiText('spDevices.loading')}</p>`;
    const r = await api<{ devices?: SpDevice[] }>('GET', bp('/api/spotify/player/devices'), undefined, true);
    if (!alive || ask !== listed || !pickerOpen) return;
    const box2 = pane(); if (!box2) return;
    if (!r.ok) {
      const why = reasonOf(r.j, r.status);
      if (stopsWhole(why)) { closePicker(); stop(why); return }
      box2.innerHTML = `<p class="small" data-sp-devs-state="failed">${why === 'quota' ? uiText('uiOpnames.spotifyRemtDezeServerEven') : uiText('spDevices.failed')}</p>`
        + `<div class="sp-devs-acts"><button type="button" class="sm" data-a="sp-devs-refresh">${uiText('uiBeheer.opnieuw')}</button> <button type="button" class="sm" data-a="sp-devs-close">${uiText('spDevices.close')}</button></div>`;
      wire(box2);
      return;
    }
    const list = orderDevices(r.j.devices ?? []);
    if (!list.length && auto) {
      // Nothing open anywhere: open Spotify first, then Opnieuw.
      closePicker();
      problem({ fatal: false, msg: uiText('uiOpnames.erStaatGeenSpotifyOpen'), open: 'https://open.spotify.com/track/' + track });
      return;
    }
    const head = auto ? `<p class="small" data-sp-devs-state="choose">${uiText('spDevices.choose')}</p>` : '';
    box2.innerHTML = !list.length
      ? `<p class="small" data-sp-devs-state="empty">${uiText('spDevices.none')}</p>`
        + `<div class="sp-devs-acts"><a href="${esc('https://open.spotify.com/track/' + track)}" target="_blank" rel="noopener noreferrer" data-a="sp-open">${icon('open')} ${uiText('uiShell.spotifyOpenen')}</a> <button type="button" class="sm" data-a="sp-devs-refresh">${uiText('spDevices.refresh')}</button> <button type="button" class="sm" data-a="sp-devs-close">${uiText('spDevices.close')}</button></div>`
      : head + `<ul class="sp-devlist" data-sp-devs-state="list">${list.map(d => {
          const on = d.active || picked?.id === d.id;
          const sub = [kindLabel(deviceKind(d.type)), d.active ? uiText('spDevices.playing') : '', d.restricted ? uiText('spDevices.restricted') : ''].filter(Boolean).join(' · ');
          return `<li><button type="button" class="sm sp-dev" data-sp-dev="${esc(d.id)}" data-name="${esc(d.name)}" aria-pressed="${on}"${d.restricted ? ' disabled' : ''}>${icon(on ? 'check' : 'device')} <span class="sp-devname">${esc(d.name)}</span> <span class="small sp-devsub">${esc(sub)}</span></button></li>`;
        }).join('')}</ul>`
        + `<div class="sp-devs-acts"><button type="button" class="sm" data-a="sp-devs-refresh">${uiText('spDevices.refresh')}</button> <button type="button" class="sm" data-a="sp-devs-close">${uiText('spDevices.close')}</button></div>`;
    wire(box2);
    (box2.querySelector<HTMLButtonElement>('[data-sp-dev]:not([disabled])') ?? box2.querySelector<HTMLButtonElement>('[data-a=sp-devs-refresh]'))?.focus({ preventScroll: true });
  };
  const wire = (el: HTMLElement) => {
    el.querySelector<HTMLElement>('[data-a=sp-devs-refresh]')?.addEventListener('click', () => void openPicker(playAfterPick));
    el.querySelector<HTMLElement>('[data-a=sp-devs-close]')?.addEventListener('click', () => { closePicker(); box.querySelector<HTMLElement>('[data-a=sp-devs]')?.focus() });
    el.querySelectorAll<HTMLButtonElement>('[data-sp-dev]').forEach(b => b.addEventListener('click', () => void choose({ id: b.dataset.spDev!, name: b.dataset.name! })));
  };
  /** Play on, or move playback to, the picked device. */
  const choose = async (d: { id: string; name: string }) => {
    const then = playAfterPick;
    picked = d; device = d.name; ++generation; clearTimeout(timer);
    pickerOpen = false; playAfterPick = false; show();
    box.querySelector<HTMLElement>('[data-a=sp-devs]')?.focus({ preventScroll: true });
    if (!started || then) { if (then) await start(true); return }
    // Spotify reports the new device a moment after the move: until then a
    // poll naming the old one is not a lost output.
    settling = performance.now() + 4000;
    const r = await playerCall('transfer', { device_id: d.id, play: clock.playing });
    if (!alive || failed(r, true)) return;
    void poll();
  };
  let generation=0;
  const poll = async () => {
    clearTimeout(timer);
    if (!alive) return;
    const request=++generation;
    const sent = performance.now();
    const r = await api<{ active: boolean; playing?: boolean; position_ms?: number; duration_ms?: number; track?: string; device?: string; name?: string; artists?: string[] }>('GET', bp('/api/spotify/player'), undefined, true);
    if (!alive || request!==generation) return;
    if (r.ok && performance.now() < settling && (r.j.device ?? '') !== device) { timer = window.setTimeout(poll, 500); return }
    // The device can change outside this page. Never send a compensating
    // pause or a resume to an unexpected output on behalf of the band.
    if(leading() && (!r.ok || lostOutput(track,device,r.j))){
      clock.set(clock.time(),false,0);
      stop(r.ok?'device':reasonOf(r.j,r.status));
      return;
    }
    if (r.ok) {
      const j = r.j;
      if (!j.active || (j.track && j.track !== track)) { meta(''); clock.poll(clock.time(), false, sent) } // stopped, or something else plays there now
      else {
        if (j.track === track) meta(spotifyMeta(j.name, j.artists)); // Spotify's attribution, live only
        if (j.duration_ms) dur = j.duration_ms / 1000;
        clock.poll((j.position_ms ?? 0) / 1000, !!j.playing, sent);
      }
      if (picked && !keepPick(picked, j)) picked = null; // moved in the Spotify app: follow it
      if ((j.device ?? '') !== device) { device = j.device ?? ''; relabel() }
    }
    if (clock.playing) timer = window.setTimeout(poll, 1000);
  };
  /** A command failed; `playing`: it was meant to make the song play (play, resume, a move). */
  const failed = (r: { ok: boolean; status: number; j: unknown }, playing = false) => {
    if (r.ok) return false;
    const why = reasonOf(r.j, r.status);
    clock.set(clock.time(), false, 0);
    if (why === 'device') { // none active, or the picked one gone: choose where it plays
      picked = null; device = '';
      if (playing) void openPicker(true); else relabel();
    }
    else if (stopsWhole(why)) stop(why);
    else problem({ fatal: false, msg: why === 'quota' ? uiText('uiOpnames.spotifyRemtDezeServerEven') : uiText('uiOpnames.spotifyReageertNuNietProbeer') });
    return true;
  };
  const target = () => picked ? { device_id: picked.id } : {};
  /** Play from the clock's spot; `fresh`: start the track again (on a newly picked device) rather than resume. */
  const start = async (fresh = false) => {
    const at = clock.time();
    clock.set(at, true);
    const r = started && !fresh ? await playerCall('resume', target()) : await playerCall('play', { track, position_ms: Math.round(at * 1000), ...target() });
    if (!alive || failed(r, true)) return;
    started = true;
    timer = window.setTimeout(poll, 600);
  };
  show();
  return {
    kind: 'spotify', label, synced: true, volume: 'none',
    via: () => viaLine('connect', device),
    time: () => clock.time(),
    duration: () => dur,
    playing: () => clock.playing,
    async play() { await start() },
    async pauseForJoin(){
      ++generation;
      clearTimeout(timer);
      const r=await playerCall('pause',{});
      if(!alive)return false;
      if(!r.ok){void poll();return false}
      clock.set(clock.time(),false,0);
      return true;
    },
    async pause() {
      ++generation;
      clock.set(clock.time(), false); clearTimeout(timer);
      const r = await playerCall('pause', {});
      if (alive && !failed(r)) void poll();
    },
    seek(t) {
      const s = Math.max(0, t);
      clock.set(s, clock.playing);
      if (started) void playerCall('seek', { position_ms: Math.round(s * 1000) }).then(r => { if (alive) failed(r) });
    },
    destroy() {
      if (clock.playing && started) void playerCall('pause', {}); // closing the dock stops the music it started
      alive = false; clearTimeout(timer); box.replaceChildren();
    },
  };
}
