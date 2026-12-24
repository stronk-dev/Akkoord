import { t as uiText, uiAttribute } from './i18n.ts';
import { t as pubText } from './i18n.ts';
// The one recording player of the app: a single <audio> element outside the
// views, so a recording (or one chapter of it) keeps playing while you move to
// songs, setlists and so on. A mini player docked at the bottom shows it
// there; the lock screen gets Media Session metadata and controls.
//
// Times are always on the recording's own timeline. When the band made a
// condensed version ("ingekorte versie") and "Alles afspelen" is off, the
// element plays that smaller file and positions are mapped through its cuts.
// Otherwise it plays the server's light loudness-normalised proxy when there
// is one and the recording is normalised (Bewerken → Niveau), else the
// uploaded file. Skips are jumped over (also skips made after the condensed
// version), a loop (A–B) wraps around, and "until" stops at the end of a
// chapter. An audition plan plays a few seconds before and after a cut.
//
// Levels (levels.ts): the recording's volume and a chapter's volume (dB, from
// the edit document) and, for the original file when the recording is
// normalised, a normalising gain estimated from the peaks are applied by a Web
// Audio GainNode, followed by a limiter and a level meter. The graph is only
// built once a recording needs it (the element then plays through Web Audio
// for good), so plain listening keeps the plain element. It runs in the shared
// listening context (listen.ts) and ends at its master gain: the listening
// volume (0–200 %, the same in every player) comes after the levels; at 100 %
// it is a gain of exactly 1 with no limiter of its own, so what you hear is
// what the levels make.
//
// The editor plays everything (skips included: you are editing them) unless
// it asks for the band's playback ("Speel zoals de band hoort").
//
// The context (playline.ts): what is playing is a take, one chapter (bound:
// played with "until"), the whole session as the band hears it, the condensed
// version or everything. Its *line* is what the Nu speelt scrubber, ±s, the
// mini player's bar and the lock screen work on: a chapter's line is only that
// chapter, a session's line has its skips taken out.

import { lowAudio, travelSource } from './travel.ts';
import { $, esc, toast, load, store, bp, owner, full } from './core.ts';
import { PARTS, singleFile, type PartPreset, type PartFile } from '../music/parts.ts';
import { stemsSource, type Source as StemSource } from './player.ts';
import { claimPlayback, playbackOwner } from './playback.ts';
import { icon } from './icons.ts';
import { setDoing } from './live.ts';
import { skipTarget, chapterAt, stepChapter, type Chapter, type Span } from '../music/segment.ts';
import { toShort, toLong } from '../music/export.ts';
import { loopTarget, sectionRepeat, type Range } from '../music/recmarks.ts';
import { makeLine, toV, toR, nudge, stepMarkV, clampLoop, type Line } from '../music/playline.ts';
import { dbToGain, gainToDb, chapterDb } from '../music/levels.ts';
import { initAudioClick, setAudioClick, type ClickSource } from './audioClick.ts';
import { partsReady, checkParts } from './recparts.ts';
import { initPitch, registerSink, pitchSlot, playbackPrefs } from './playstate.ts';
import { audioRates } from './speed.ts';
import { listenCtx, listenResume, mediaNode, busIn, manage, volHtml } from './listen.ts';

/** baked: rendered by the server, chapter gains and normalising are in the audio. */
export interface PShort { id: number; duration: number; cuts: Span[]; baked?: boolean }
export interface PRec {
  // Releases have a separate, audience-checked source and never expose a band's recording.
  release?: { url: string; page: string; owner: string; band: number; card?: number; followed?: boolean };
  rev?: number;
  id: number; name: string; day: string; duration: number; chapters: (Chapter & { gain?: number; id?: string; marks?: { t: number; label: string }[] })[]; skips: Span[]; short?: PShort | null;
  proxy?: boolean; // the server made a light, normalised listening copy
  gain?: number; // the whole recording's volume, dB
  recNorm?: boolean; // the recording is normalised (default on)
  normDb?: number; // the browser's normalising gain for the original file, dB
  uploadedBy?: string;
  band?: boolean; // only band-visible performances can be rated
  pills?: string; // the take's context pills (takepills.ts), drawn under the title in the mini player
  take?: boolean; // a published take (its own timeline)
  song?: number; part?: string; event?: number; // for Nu speelt's links (the song, the sessie)
  peaks?: number[]; // the stored overview (pairs), for Nu speelt's waveform
}
export type Source = 'short' | 'proxy' | 'orig';
type Ev = 'tick' | 'state' | 'cue';

let au: HTMLAudioElement;
let rec: PRec | null = null;
let relinquish: (() => void) | null = null;
let ephemeralID = -1;
interface Preview {
  url: string; name: string; context: string; start?: number; duration?: number;
  onClose?: () => void;
}
let preview: Preview | null = null;

// Meespelen owns the provider clock and sheet-specific behaviour. The same
// transport drives Nu speelt, the mini player, stage and lock screen.
// Source time stays separate from the player's virtual chapter/section
// clock. A follow session must never impersonate a recording or its owner.
export interface WaveSource {
  id: number;
  duration: number;
  peaks?: number[];
  line?: Line;
}
export interface PlayAlong {
  livePage?(): { id:number; returnLabel:string; hidden:boolean };
  /** Only the exact public-to-band performance currently selected by Luisteren. */
  bandSlot(): QItem | undefined;
  clickContext(): ClickSource | null;
  waveforms(): WaveSource[];
  time(): number;
  playing(): boolean;
  play(): void;
  pause(): void;
  seek(t: number): void;
  setLoop(r: Range | null): void;
  loop(): Range | null;
  speed(): number;
  volume(): string;
  source(): string;
  destroy(): void;
}
let follow: PlayAlong | null = null;
export const following = () => follow;
let lastSecond = -1;
export function beginFollow(controller: PlayAlong) {
  closePlayer();
  relinquish = claimPlayback('follow', closePlayer);
  follow = controller;
  rec = { id: ephemeralID--, name: uiText('uiOpnames.meespelen'), day: '', duration: 0, skips: [], chapters: [] };
  started = true;
  lastSecond = -1;
}

/** Source, title, section or duration changed. Keep the existing clock. */
export function updateFollow(title: string, duration: number, sections: Chapter[]) {
  if (!follow || !rec) return;
  rec.name = title;
  rec.duration = duration;
  rec.chapters = sections;
  media(); drawMini(); emit('state');
  // A metronome or manual clock must not inherit the previous seek range.
  if (!duration && 'mediaSession' in navigator) {
    try { navigator.mediaSession.setPositionState() } catch { /* unavailable */ }
  } else mediaPosition();
}
export function tickFollow() {
  if (!follow || !rec) return;
  const second = Math.floor(pos());
  if (second !== lastSecond) { mediaPosition(); lastSecond = second }
  if ('mediaSession' in navigator) {
    const next = isPlaying() ? 'playing' : 'paused';
    if (navigator.mediaSession.playbackState !== next) navigator.mediaSession.playbackState = next;
  }
  emit('tick'); drawMiniTime();
}
export const currentPreview = () => preview;
export function closePreview() { if (preview) closePlayer() }

/** A short-lived audition uses the recording transport, never a recording ID,
 * saved mixer preference, request for peaks, rating or discussion. */
export function playPreview(item: Preview) {
  closePlayer();
  preview = item;
  relinquish = claimPlayback('preview', closePlayer);
  rec = { id: ephemeralID--, name: item.name, day: '', duration: item.duration || 0, skips: [], chapters: [] };
  srcOverride = item.url;
  setSrc(item.start || 0);
  media(); play(); emit('state'); drawMini();
}
let srcOverride = ''; // a local file during upload, or an audience-checked release
let shortOn = false;
let all = load('akkoord.rec.all', false);
let speed = 1;
let practice: ReturnType<typeof playbackPrefs> | undefined;
let speedScope = '';
let playingSet = false;
// Listening always follows the recording's own level (Bewerken → Niveau); the per-listener toggle is gone (S54).
const norm = true;
let loop: Range | null = null;
let bound: Span | null = null; // one chapter (or a song's span) is the context: playback stops at its end
let plan: Span[] | null = null, planIdx = 0; // audition: play these in turn, then stop
let shuttleRate: number | null = null; // J/K/L: a temporary rate until K or pause
let src: Source = 'orig';
let edit: 'all' | 'band' | null = null; // the editor: plays everything, or as the band hears it
let actx: AudioContext | null = null, gainNode: GainNode | null = null, meter: AnalyserNode | null = null, meterBuf: Float32Array<ArrayBuffer> | null = null;
let started = false; // the mini player shows once something played
let viewing = 0; // the recording the Opnames view shows
// A listening queue (a setlist's reference takes, a sessie): played in turn, each from the start.
export type QItem = PRec & { chapter?: string; occurrence?: string; gig?: number; qs?: number; qe?: number; via?: string; link?: 'spotify' }; // qs/qe: play only that span (a song in a longer recording); via: what this is ("Referentie-take van de band"); link: no recording, the song's Spotify track plays whole (E41)
let queue: QItem[] = [], qi = -1;
// The same mini-player and media-key queue can drive Meespelen. Its
// controller owns the clock, the recording player never loads a second one.
let runEntry: ((index: number, play: boolean) => void) | undefined;
export function followQueue(items: QItem[], step?: typeof runEntry) {
  if (!follow) return;
  queue = items; qi = -1; runEntry = step;
  if (step) queueTo(0, true);
  else { drawMini(); emit('state') }
}
let raf = 0;
let pending: number | null = null; // element time to go to once the metadata is there
const subs: Array<(e: Ev) => void> = [];
// A saved song choice is never evidence that this recording has parts.
// Only select it after the current member's parts check has succeeded.
export function restoreParts(id:number) {
  if (!practice || !rec || rec.id !== id || edit || follow || !partsReady(id)) return;
  selectPartPreset(practice.preset(),false);
}

function recordingPitch() {
  if (follow) return;
  if (!rec || rec.id <= 0 || preview || edit || srcOverride) { practice=undefined; speedScope=''; registerSink(null); return }
  const item = queue[qi] ?? rec as QItem;
  const transpose = item.gig;
  const chapter = rec.chapters.length === 1 ? rec.chapters[0] : rec.chapters[boundChapter()];
  const song = item.song || chapter?.song;
  const scope = JSON.stringify([owner(), rec.id, song, transpose, item.occurrence]);
  if (speedScope !== scope) {
    speedScope = scope;
    playingSet = transpose != null;
    const previous = practice;
    practice = playbackPrefs(song,rec.id);
    speed = practice.rate(playingSet ? 'setlist' : 'recording',audioRates);
    au.playbackRate = shuttleRate ?? speed;
    mixing?.source.setRate!(au.playbackRate);
    if (previous?.scope !== practice.scope && preset !== 'all') selectPartPreset('all',false);
    if (full() && practice.preset() !== 'all') {
      if (partsReady(rec.id)) restoreParts(rec.id);
      else checkParts(rec.id);
    }
  }
  registerSink({
    recording: rec.id, key: 'r' + rec.id, audio: au, song,
    source: mixing ? 'stems' : 'audio', context: transpose == null ? 'recording' : 'setlist',
    transpose, occurrence: item.occurrence, title: rec.name || uiText('firstcard.recording'),
    controls: () => ({ speed, rates:audioRates, rate:setSpeed, preset, choose:selectPartPreset, mix:partMixer() }),
  });
}
function refreshClick() {
  if (follow) return setAudioClick(follow.clickContext());
  if (!rec || rec.id <= 0 || preview || edit || plan || srcOverride) return setAudioClick(null);
  const l = line();
  const edges = [...l.gaps.map(g => toV(l, g.start)), ...rec.chapters.flatMap(c => [toV(l,c.start), toV(l,c.end)])];
  setAudioClick({
    audio: au, recording: rec.id, key: JSON.stringify([rec.id, rec.rev, qi, l.lo, l.hi, edges, l.gaps, shortOn && rec.short?.id]),
    time: () => toV(l,pos()), start: () => loop ? toV(l,loop.start) : 0, end: () => loop ? toV(l,loop.end) : l.length, edges, toggle,
  });
}
const emit = (e: Ev) => {
  if (e === 'state') refreshClick();
  if (e === 'state') recordingPitch();
  for (const f of subs) f(e);
};

export const onPlayer = (f: (e: Ev) => void) => { subs.push(f) };
export const playing = () => rec;
export const isPlaying = () => follow ? follow.playing() : !!rec && !au.paused;
export const playAll = () => all;
export const recordingSpeed = () => speed;
export const playSpeed = () => follow ? follow.speed() : recordingSpeed();
export const currentLoop = () => follow ? follow.loop() : loop;
export const usesShort = () => shortOn;
/** What the element plays: the condensed version, the server's proxy or the original. */
export const source = () => src;
export const auditioning = () => !!plan;
export const audioEl = () => follow ? document.querySelector<HTMLAudioElement>('#plAudio') ?? au : au;
const audioUrl = (id: number) => bp(`/api/recordings/${id}/audio`);
export const partUrl = (id: number, name: PartFile) => audioUrl(id) + '?v=part:' + name;
let preset: PartPreset = 'all';
let mixing: { native: HTMLAudioElement; host: HTMLElement; source: StemSource } | null = null;
export const partPreset = () => preset;
export const partMixer = () => mixing?.source.mix;
export const mixBus = () => mixing ? gainNode : null;
const dur = () => follow ? rec?.duration ?? 0 : rec ? (rec.duration || (Number.isFinite(au.duration) ? (shortOn ? toLong(au.duration, rec.short!.cuts) : au.duration) : 0)) : 0;
export const duration = dur;

/** Position on the recording's timeline. */
export function pos(): number {
  if (!rec) return 0;
  if (follow) return Math.max(0, follow.time());
  const t = pending ?? (au.currentTime || 0);
  return shortOn ? toLong(t, rec.short!.cuts) : t;
}

/** Skips are jumped over (the band's playback). */
const skipping = () => edit ? edit === 'band' : !all;
const recNormOn = (r: PRec) => r.recNorm !== false;
function sourceOf(r: PRec | null): Source {
  if (!r || srcOverride || preset !== 'all') return 'orig';
  if (r.short && !edit && !all) return 'short';
  return r.proxy && (edit || norm) && recNormOn(r) ? 'proxy' : 'orig';
}
function urlOf(r: PRec, k: Source) { return singleFile(preset) ? partUrl(r.id, preset) : srcOverride || (k === 'short' ? audioUrl(r.short!.id) : k === 'proxy' ? audioUrl(r.id) + (lowAudio() ? '?v=rlow' : '?v=proxy') : audioUrl(r.id)) }
const wantSrc = (r: PRec) => !follow && !mixing && urlOf(r, sourceOf(r)) !== au.dataset.src;

function setSrc(t: number) {
  if (!rec || mixing) return;
  src = sourceOf(rec);
  shortOn = src === 'short';
  const url = urlOf(rec, src), was = !au.paused;
  if (au.dataset.src !== url) {
    au.pause();
    pending = null;
    au.src = url; au.dataset.src = url;
    au.load(); au.playbackRate = shuttleRate ?? speed;
  }
  seekTo(t);
  if (was) play();
}

// Only the mixer needs four elements. Temporarily use its leader as the
// clock and feed the four individual faders into the ordinary level chain.
// The native element keeps its own route for single-file/lock-screen playback.
function stopMix() {
  if (!mixing) return;
  au = mixing.native;
  mixing.source.destroy();
  mixing.host.remove();
  mixing = null;
  pending = null;
  au.id = 'recAudio';
}
function partsFailed() {
  if (preset === 'all') return;
  selectPartPreset('all',false);
  toast(uiText('uiOpnames.sporenLadenLukteNietJe'));
}
export function selectPartPreset(next: PartPreset, remember = true) {
  if (!rec || follow || preset === next || (next !== 'all' && (!owner() || !full() || srcOverride || edit))) return;
  const t = pos(), was = !au.paused;
  if (next === 'mix' && !levelsChain()) { toast(uiText('uiOpnames.geenMixerInDezeBrowser')); return }
  stopMix();
  preset = next;
  if (remember) practice?.choose(next);
  if (next === 'mix') {
    const native = au, id = rec.id;
    native.pause();
    native.removeAttribute('id');
    const host = document.createElement('div');
    host.hidden = true;
    document.body.append(host);
    const parts = Object.entries(PARTS).map(([k, label]) => ({ url: partUrl(id, k as PartFile), label }));
    const source = stemsSource(parts, rec.name, host, { output: gainNode!, fail: partsFailed });
    if (source.mix) practice?.bind(source.mix,Object.keys(PARTS));
    mixing = { native, host, source };
    au = host.querySelector('audio')!;
    bindAudio(au);
    src = 'orig'; shortOn = false;
    source.setRate!(shuttleRate ?? speed);
    seekTo(t);
  } else {
    setSrc(t);
  }
  applyGain();
  if (was && au.paused) play();
  emit('state'); drawMini(); mediaPosition();
}

/** Put a recording in the player (paused), keeping it if it is already there. src: play a local file instead. */
export function loadRec(r: PRec, src = '') {
  relinquish = claimPlayback('recording', closePlayer);
  if (qi >= 0 && queue[qi]?.id !== r.id) { queue = []; qi = -1 } // something else: the queue ends
  if (rec?.id === r.id && srcOverride === src) { rec = r; if (wantSrc(r)) setSrc(pos()); emit('state'); return }
  stopMix();
  preset = 'all';
  speed = 1; speedScope = ''; practice = undefined;
  rec = r; srcOverride = src; loop = null; bound = null; plan = null;
  au.dataset.listenRelease = r.release ? String(-r.id) : ''; // an offline copy plays from a blob (listencount.ts)
  setSrc(0);
  media();
  emit('state'); drawMini();
}

/** Play recordings one after another from the start (a setlist, a sessie). */
export function playQueue(items: QItem[], start = 0) {
  if (!items.length) return;
  // Retire any preview before installing the queue. Its teardown clears it.
  relinquish = claimPlayback('recording', closePlayer);
  queue = items; qi = -1;
  queueTo(Math.max(0, Math.min(start, items.length - 1)));
}
addEventListener('akkoord-travel-removed', e=>{ if (srcOverride === (e as CustomEvent).detail) closePlayer() });
export const queueItems = (): readonly QItem[] => queue;
export function queueTo(i: number, start = false) {
  const r = queue[i];
  if (!r) return;
  if (follow && runEntry) { qi = i; runEntry(i, start); return }
  qi = -1; speedScope = ''; loadRec(r, r.release ? travelSource(-r.id) || r.release.url + (lowAudio() ? '?v=rlow' : '') : undefined); qi = i;
  seek(r.qs ?? 0); bound = r.qe != null ? { start: r.qs ?? 0, end: r.qe } : null; play(); emit('state'); drawMini();
}
/** Next (1) or previous (-1) in the queue; false when there is none. */
export function queueStep(dir: 1 | -1, start = false): boolean {
  if (qi < 0 || !queue[qi + dir]) return false;
  queueTo(qi + dir, start);
  return true;
}
/** The queue and where it is (for the mini player and tests). */
export const queueState = () => ({ items: queue.map(q => q.id), at: qi });

/** The recording was edited (chapters, skips, a new condensed version): use the new data. */
export function sync(r: PRec) {
  if (rec?.id !== r.id) return;
  const t = pos();
  rec = r;
  if (wantSrc(r)) setSrc(t);
  applyGain();
  refreshClick();
  media(); drawMini();
}

/** Go to t (the user's seek: an audition in progress stops). Outside the chapter being played, the context is the whole recording again. */
export function seek(t: number) {
  plan = null;
  if (bound && (t < bound.start - 0.5 || t > bound.end + 0.5)) { bound = null; emit('state') }
  seekTo(t);
  if (!follow) emit('cue');
}
function seekTo(t: number) {
  if (!rec) return;
  if (follow) { follow.seek(t); return }
  const d = dur();
  t = Math.max(0, d ? Math.min(t, d) : t);
  const x = shortOn ? toShort(t, rec.short!.cuts) : t;
  if (au.readyState >= 1) seekAudio(x); else pending = x;
  emit('tick'); drawMiniTime();
}

function seekAudio(x: number) {
  if (mixing) mixing.source.seek(x);
  else au.currentTime = x;
  pending = null;
}
export function play() {
  if (!rec) return;
  if (follow) { follow.play(); return }
  recordingPitch();
  if (bound && !plan && pos() >= bound.end - 0.1) seekTo(toR(line(), 0)); // at the end of the chapter: from its start
  if (skipping() && !shortOn && !plan) { const k = skipTarget(pos(), rec.skips); if (k !== null) seekTo(k) }
  graph();
  listenResume();
  au.playbackRate = shuttleRate ?? speed;
  au.preservesPitch = true;
  (au as any).webkitPreservesPitch = true;
  started = true;
  if (mixing) { mixing.source.setRate!(au.playbackRate); mixing.source.play() }
  else au.play().catch(e => { if (e.name !== 'AbortError' && preset === 'all') toast(uiText('uiOpnames.afspelenLukteNiet')) });
}
/** Show the loaded recording in the mini player, paused, ready for one tap on play (a notice landing at a take's remark, G25 J6). */
export function ready() { if (!rec || follow) return; started = true; drawMini() }
export const pause = () => { if (follow) follow.pause(); else if (mixing) mixing.source.pause(); else au.pause() };
export function toggle() { if (!rec) return; if (isPlaying()) pause(); else play() }
/** ±s on the context's line: clamped to a chapter, never into a skip (playline.ts). */
export function skipBy(s: number) { if (!rec) return; plan = null; seekTo(follow && !dur() ? pos() + s : nudge(line(), pos(), s)); if (!follow) emit('cue') }
/** Go to time v on the context's line. */
export function seekLine(v: number) { if (!rec) return; plan = null; seekTo(toR(line(), v)); if (!follow) emit('cue') }
export function step(dir: 1 | -1): boolean {
  if (!rec) return false;
  const i = stepChapter(pos(), rec.chapters, dir);
  if (i < 0) return false;
  seek(rec.chapters[i].start);
  return true;
}

export function setAll(v: boolean) {
  all = v; store('akkoord.rec.all', v);
  if (rec && wantSrc(rec)) setSrc(pos());
  emit('state');
}
/**
 * The editor: 'all' plays everything (skips too) at the editor's levels,
 * 'band' plays as the band hears it, null is plain listening again.
 */
export function setEditMode(m: 'all' | 'band' | null) {
  if (m) selectPartPreset('all', false);
  edit = m;
  if (rec && wantSrc(rec)) setSrc(pos());
  if (m) graph();
  applyGain();
  emit('state');
}
export const editMode = () => edit;
/** J/K/L: play at rate until K (null) or a pause; does not change the chosen speed. */
export function shuttleTo(rate: number | null) {
  shuttleRate = rate && rate !== 1 ? rate : null;
  au.playbackRate = shuttleRate ?? speed;
  mixing?.source.setRate!(au.playbackRate);
  emit('state');
}
export const shuttling = () => shuttleRate;
/** Audition: play each span in turn (a few seconds before a cut, then after it), then stop. */
export function playPlan(spans: Span[]) {
  if (!rec || !spans.length) return;
  loop = null;
  plan = spans; planIdx = 0;
  seekTo(spans[0].start);
  play();
  emit('state');
}

// ---------- levels (Web Audio, only when needed) ----------
/** The gain (dB) to apply at t on top of what the element plays. */
export function levelDb(t = pos()): number {
  if (!rec) return 0;
  if (src === 'short' && rec.short?.baked) return 0; // the server rendered it with all levels
  const normed = src === 'orig' && (edit || norm) && recNormOn(rec) ? rec.normDb ?? 0 : 0;
  return normed + (rec.gain ?? 0) + chapterDb(t, rec.chapters);
}
function needsGraph(): boolean {
  if (!rec) return false;
  return !!edit || rec.chapters.some(c => (c.gain ?? 0) !== 0) || levelDb(0) !== 0;
}
function levelsChain() {
  if (gainNode) return gainNode;
  try {
    const c = listenCtx(), out = busIn();
    if (!c || !out) return null;
    actx = c;
    gainNode = actx.createGain();
    // A limiter after the gain: a boosted recording does not distort on its loudest hits.
    const lim = actx.createDynamicsCompressor();
    lim.threshold.value = -1; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.002; lim.release.value = 0.1;
    meter = actx.createAnalyser(); meter.fftSize = 2048;
    gainNode.connect(lim).connect(out);
    gainNode.connect(meter); // the meter shows the level before the limiter: clipping shows
    listenResume();
    applyGain();
    return gainNode;
  } catch { actx = null; gainNode = null; meter = null; return null }
}
let wired = false;
function graph() {
  if (mixing || wired || !needsGraph()) { if (actx?.state === 'suspended') actx.resume().catch(() => {}); return }
  const chain = levelsChain(), node = chain && mediaNode(au);
  if (!chain || !node) return;
  node.disconnect();
  node.connect(chain);
  wired = true;
  applyGain();
}
function applyGain() {
  if (!gainNode || !actx || !rec) return;
  const g = dbToGain(levelDb());
  if (Math.abs(gainNode.gain.value - g) > 1e-3) gainNode.gain.setTargetAtTime(g, actx.currentTime, 0.015);
}
/** The level now (peak dBFS over the last ~40 ms, after the gains), or null without a meter or when paused. */
export function meterDb(): number | null {
  if (!meter || au.paused) return null;
  if (!meterBuf || meterBuf.length !== meter.fftSize) meterBuf = new Float32Array(meter.fftSize);
  meter.getFloatTimeDomainData(meterBuf);
  let m = 0;
  for (let i = 0; i < meterBuf.length; i++) { const v = Math.abs(meterBuf[i]); if (v > m) m = v }
  return gainToDb(m);
}
export function setSpeed(v: number) {
  speed = v;
  if (!edit && !follow) practice?.rememberRate(playingSet ? 'setlist' : 'recording',v);
  mixing?.source.setRate!(v);
  au.playbackRate = v; au.preservesPitch = true; (au as any).webkitPreservesPitch = true;
  emit('state');
}
/** Loop A–B (null: off). Playback that is outside the loop moves into it. */
export function setLoop(r: Range | null) {
  if (follow) { follow.setLoop(r); return }
  loop = r;
  if (r && bound && (r.start < bound.start - 0.5 || r.end > bound.end + 0.5)) bound = null;
  if (r && rec && (pos() < r.start || pos() >= r.end)) seek(r.start);
  emit('state'); drawMini();
}
/**
 * Herhaal sectie (one tap on a section's name, the pedal or R): repeat chapter
 * i, or the one playing, from its start. In Meespelen the chapters are the
 * song's sections on the source's clock. The same again stops repeating and
 * playback runs on. Returns the chapter now repeating, -1 for off, undefined
 * when there is nothing to repeat here.
 */
export function repeatSection(i?: number): number | undefined {
  if (!rec) return undefined;
  const spans = rec.chapters, r = sectionRepeat(currentLoop(), spans, pos(), dur(), i);
  if (r === undefined) return undefined;
  setLoop(r);
  if (!r) return -1;
  seek(r.start);
  return i ?? spans.findIndex(s => s.start === r.start);
}
/**
 * Stop when playback reaches t (one chapter from a song's panel): that chapter
 * (the one ending at t) becomes the context. null: the whole recording.
 */
export function setUntil(t: number | null) {
  if (t === null || !rec) bound = null;
  else {
    const p = pos(), c = rec.chapters.find(c => Math.abs(c.end - t) < 0.05 && c.start <= p + 0.5);
    bound = { start: c ? c.start : Math.min(p, t), end: t };
  }
  emit('state'); drawMini(); mediaPosition();
}

// ---------- the context ----------
export type CtxKind = 'take' | 'chapter' | 'session' | 'short' | 'full';
/** What is playing: a take, one chapter, the session as the band hears it, the condensed version, or everything. */
export function ctxKind(): CtxKind {
  if (!rec) return 'full';
  if (rec.take) return 'take';
  if (bound) return 'chapter';
  if (shortOn) return 'short';
  if (skipping() && rec.skips.length) return 'session';
  return 'full';
}
/** The context's line (playline.ts). */
export function line(): Line {
  if (!rec) return makeLine({ duration: 0, chapters: [], skips: [], skipping: false });
  return makeLine({ duration: dur(), chapters: rec.chapters, skips: rec.skips, cuts: shortOn ? rec.short!.cuts : [], skipping: skipping(), bound });
}
export const currentBound = () => bound;
/** The chapter the context is bound to, -1 for none. */
export function boundChapter(): number {
  if (!rec || !bound) return -1;
  const b = bound;
  return rec.chapters.findIndex(c => Math.abs(c.start - b.start) < 0.5 && Math.abs(c.end - b.end) < 0.5);
}
/** Make chapter i the context and go to its start (the overview strip, next/previous chapter). */
export function playChapter(i: number) {
  const c = rec?.chapters[i];
  if (!c) return;
  bound = { start: c.start, end: c.end }; plan = null;
  loop = clampLoop(line(), loop);
  seekTo(toR(line(), 0));
  emit('cue'); emit('state'); drawMini(); media(); mediaPosition();
}
/** A chapter has something to hear in the current playback (not all skipped). */
const audibleCh = (i: number) => !!rec && makeLine({ duration: dur(), chapters: [], skips: rec.skips, cuts: shortOn ? rec.short!.cuts : [], skipping: skipping(), bound: rec.chapters[i] }).length > 0.5;
/**
 * Next (1) or previous (-1) within the context: the next take in a queue, the
 * neighbouring chapter (which becomes the context) for one chapter, else the
 * next chapter start on the line. Back from more than 2 s in restarts.
 */
export function stepCtx(dir: 1 | -1): boolean {
  if (!rec) return false;
  if (follow && !dur()) return step(dir); // manual clock or metronome: section starts, no finite timeline
  const l = line(), v = toV(l, pos());
  if (dir < 0 && v > 2 && (bound || (qi >= 0 && queue.length > 1) || !l.marks.length)) { seekLine(0); return true }
  if (qi >= 0 && queue.length > 1) return queueStep(dir);
  if (bound) {
    const i = boundChapter();
    if (i < 0) return false;
    for (let j = i + dir; j >= 0 && j < rec.chapters.length; j += dir) if (audibleCh(j)) { playChapter(j); return true }
    return false;
  }
  const m = stepMarkV(l, v, dir);
  if (m === null) return false;
  seekLine(m);
  return true;
}
/** The lock screen's seek step: 5 s in a take, 15 s in a session or chapter. */
export const seekStep = () => rec?.take ? 5 : 15;
/** Something is loaded and was played (the mini player shows for it). */
export const loaded = () => !!rec && started;

/** Stop and forget (the mini player's close button). */
export function closePlayer() {
  relinquish?.(); relinquish = null;
  const cleanup = preview?.onClose;
  const previous = follow;
  runEntry = undefined;
  follow = null;
  previous?.destroy();
  preview = null;
  if (mixing) stopMix();
  setDoing('listen', false);
  pending = null; shortOn = false;
  speed = 1; practice = undefined; speedScope = ''; preset = 'all';
  cancelAnimationFrame(raf);
  au.pause(); rec = null; loop = null; bound = null; plan = null; shuttleRate = null; started = false; srcOverride = ''; queue = []; qi = -1;
  au.removeAttribute('src'); delete au.dataset.src; au.load();
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
    try { navigator.mediaSession.setPositionState() } catch { /* unavailable */ }
  }
  cleanup?.();
  emit('state'); drawMini();
}

/** The Opnames view shows a recording (it has its own keys and player there). */
export const viewingRec = () => viewing > 0 && $('vRec').classList.contains('active');
/** The Opnames view shows recording id (0: none): no mini player for it there. */
export function setViewing(id: number) {
  viewing = id;
  if (rec && id === rec.id && bound) { bound = null; emit('state') } // the recording's page: the whole recording
  drawMini();
}

// ---------- the clock ----------
function tick() {
  if (!rec || follow) return;
  const t = pos(), d = dur();
  applyGain();
  if (plan && !au.paused) {
    const seg = plan[planIdx];
    if (t >= seg.end - 0.02) {
      if (++planIdx >= plan.length) { plan = null; au.pause(); emit('state') }
      else seekTo(plan[planIdx].start);
      return;
    }
    emit('tick'); drawMiniTime();
    return;
  }
  if (!au.paused) {
    const lt = loopTarget(t, loop);
    if (lt !== null) { seekTo(lt); return }
    if (bound && t >= bound.end - 0.05) { au.pause(); emit('tick'); drawMiniTime(); if (qi >= 0) queueStep(1); return }
    if (skipping()) {
      const k = skipTarget(t, rec.skips);
      if (k !== null) {
        if (bound && k >= bound.end - 0.05 && !(loop && k >= loop.end)) { au.pause(); seekTo(bound.end); if (qi >= 0) queueStep(1); return }
        const back = loop && k >= loop.end ? loop.start : null;
        if (back !== null) seekTo(back);
        else if (k >= d - 0.05) { au.pause(); seekTo(d) }
        else seekTo(k);
        return;
      }
    }
  }
  emit('tick');
  drawMiniTime();
}
function frame() { cancelAnimationFrame(raf); if (!au.paused) { tick(); raf = requestAnimationFrame(frame) } }

// ---------- Media Session (lock screen, headphones) ----------
let lastCh = -2;
function media() {
  if (!('mediaSession' in navigator) || !rec) return;
  const i = chapterAt(pos(), rec.chapters);
  lastCh = i;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: follow ? rec.name : i >= 0 ? rec.chapters[i].title || `${uiText('uiLiedjes.nummer')} ${i + 1}` : rec.name || uiText('firstcard.recording'),
      artist: rec.release?.owner ?? 'Akkoord', album: follow?.source() || preview?.context || rec.name || rec.day,
      artwork: [{ src: '/brand/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    });
  } catch { /* old browsers */ }
}
function mediaPosition() {
  if (!('mediaSession' in navigator) || !rec) return;
  const d = dur();
  // The lock screen shows the context's line (a chapter, the session without its skips).
  const l = line();
  if (d > 0 && l.length > 0) try { navigator.mediaSession.setPositionState({ duration: l.length, position: Math.min(l.length, toV(l, pos())), playbackRate: follow ? follow.speed() : au.playbackRate || 1 }) } catch { /* not supported */ }
}
function mediaActions() {
  if (!('mediaSession' in navigator)) return;
  const set = (a: MediaSessionAction, f: MediaSessionActionHandler) => { try { navigator.mediaSession.setActionHandler(a, f) } catch { /* unsupported action */ } };
  set('play', () => play());
  set('pause', () => pause());
  // Our step, not the browser's: 15 s through a session or chapter, 5 s in a take; all on the context's line.
  set('seekbackward', () => skipBy(-seekStep()));
  set('seekforward', () => skipBy(seekStep()));
  set('previoustrack', () => { stepCtx(-1) });
  set('nexttrack', () => { stepCtx(1) });
  set('seekto', d => { if (d.seekTime !== undefined) seekLine(d.seekTime) });
  set('stop', () => closePlayer());
}

// ---------- the mini player ----------
function clock(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
}
// Shown wherever you are, also on the open recording itself (band leader, 17 Dec: one widget that never hides).
const miniShown = () => !!rec && started && !follow?.livePage?.().hidden;
function drawMini() {
  const el = document.getElementById('recMini');
  if (!el) return;
  const show = miniShown();
  el.hidden = !show;
  // Nothing plays: the mini player's place may offer to go on where you were (W54, resume.ts).
  const o = !show ? offer?.html() ?? '' : '';
  if (o) { el.hidden = false; el.dataset.offer = '1'; el.setAttribute('aria-label', uiText('resume.region')); el.innerHTML = o; miniHook?.(false); return }
  delete el.dataset.offer;
  if (!show || !rec) { miniHook?.(false); return }
  const broadcast=follow?.livePage?.();
  if (broadcast) {
    el.setAttribute('aria-label',rec.name);
    el.innerHTML=`<button class="sm pri" data-m="play">${icon(isPlaying()?'pause':'play')}</button>
      <a class="rmt" data-m="open" href="/live/${broadcast.id}"><b>${esc(rec.name)}</b><span>${esc(broadcast.returnLabel)}</span></a>
      <span class="small" id="recMiniT"></span><button class="sm rmx" data-m="x" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button>`;
    drawMiniTime();return;
  }
  const q = qi >= 0 && queue.length > 1;
  el.setAttribute('aria-label', follow ? uiText('uiOpnames.meespelen') : preview ? 'Fragment' : uiText('uiOpnames.opnameSpeelt'));
  const focus = el.contains(document.activeElement) ? (document.activeElement as HTMLElement)?.dataset.m : '';
  el.innerHTML = `${q ? `<button class="sm" data-m="qprev" aria-label="${uiAttribute('firstmovie.prev')}" data-tip="${uiAttribute('uiOpnames.vorigeInDeRij')}"${qi > 0 ? '' : ' disabled'}>${icon('prev')}</button>` : `<button class="sm" data-m="back" aria-label="${uiAttribute('uiOpnames.n15SecondenTerug')}" data-tip="${uiAttribute('uiOpnames.n15SecondenTerug')}">${icon('rew')}<small>15</small></button>`}
    <button class="sm pri" data-m="play" aria-label="${uiAttribute('uiOpnames.afspelenOfPauzeren')}">${icon(isPlaying() ? 'pause' : 'play')}</button>
    ${q ? `<button class="sm" data-m="qnext" aria-label="${uiAttribute('firstmovie.next')}" data-tip="${uiAttribute('uiOpnames.volgendeInDeRij')}"${qi < queue.length - 1 ? '' : ' disabled'}>${icon('next')}</button>` : `<button class="sm" data-m="fwd" aria-label="${uiAttribute('uiOpnames.n15SecondenVooruit')}" data-tip="${uiAttribute('uiOpnames.n15SecondenVooruit')}">${icon('ffw')}<small>15</small></button>`}
    ${rec.id > 0 ? `<a class="rmt" href="/opnames/${rec.id}" data-m="open" data-tip="${uiAttribute('uiOpnames.naarDeOpname')}">` : '<span class="rmt">'}${follow ? `<span class="rmvia small">${esc(follow.source())}</span>` : preview ? `<span class="rmvia small">${esc(preview.context)}</span>` : qi >= 0 && queue[qi]?.via ? `<span class="rmvia small">${esc(queue[qi].via!)}</span>` : ''}<b>${esc(rec.name || uiText('firstcard.recording'))}</b><span class="small" id="recMiniT"></span>${rec.pills ? `<span class="rmp">${rec.pills}</span>` : ''}${rec.id > 0 ? '</a>' : '</span>'}
    ${qi >= 0 || follow ? pitchSlot() : ''}
    ${follow ? follow.volume() : volHtml({ kind: 'pop' })}
    <button class="sm rmup" data-m="expand" aria-label="${uiAttribute('uiOpnames.nuSpeeltOpenen')}" aria-expanded="false" data-tip="${uiAttribute('uiOpnames.groterScrubbenHoofdstukkenSnelheid')}">${icon('up')}</button>
    <button class="sm rmx" data-m="x" aria-label="${uiAttribute('firstcard.close')}" data-tip="${uiAttribute('uiOpnames.stoppenEnSluiten')}">${icon('x')}</button>
    <div class="rmbar" role="slider" tabindex="0" aria-label="${uiAttribute('live.position')}"><i class="rmfill"></i><i class="rmknob"></i></div>`;
  drawMiniTime();
  if (focus) el.querySelector<HTMLElement>(`[data-m="${focus}"]`)?.focus({ preventScroll: true });
}
function drawMiniTime() {
  const t = document.getElementById('recMiniT');
  if (!t || !rec) return;
  const p = pos(), i = chapterAt(p, rec.chapters), l = line();
  if (i !== lastCh) media();
  const title = i >= 0 ? rec.chapters[i].title || `${uiText('uiLiedjes.nummer')} ${i + 1}` : '';
  // The time on the context's line: a chapter from its start, a session without its skips.
  t.textContent = [title && title !== rec.name ? title : '', qi >= 0 && queue.length > 1 ? `${qi + 1}/${queue.length}` : '', l.length ? `${clock(toV(l, p))} / ${clock(l.length)}` : clock(p), currentLoop() ? 'herhalen' : ''].filter(Boolean).join(' · ');
  const pb = document.querySelector('#recMini [data-m=play]');
  const active = isPlaying();
  if (pb && pb.getAttribute('data-p') !== String(active)) {
    pb.setAttribute('data-p', String(active)); pb.innerHTML = icon(active ? 'pause' : 'play');
    pb.setAttribute('aria-label', active ? uiText('learn.pause') : uiText('context.play'));
  }
  miniHook?.(true);
}
// ---------- where you were (W54) ----------
let offer: { html(): string; tap(m: string): void } | null = null;
/** resume.ts: the offer drawn in the mini player's place while nothing plays. */
export function setResumeOffer(o: typeof offer) { offer = o; drawMini() }
export const redrawMini = () => drawMini();
/** The take in the player, to keep for Verder luisteren: only a band recording that played, never a preview, release, local file or Meespelen. */
export function resumeSpot(): { id: number; name: string; t: number; duration: number } | null {
  if (!rec || rec.id <= 0 || !started || preview || rec.release || follow || srcOverride || edit) return null;
  return { id: rec.id, name: rec.name, t: pos(), duration: rec.duration || dur() };
}
/** Nu speelt (nowplaying.ts) draws the mini player's bar and follows the mini player (shown: false when it hides). */
let miniHook: ((shown: boolean) => void) | null = null;
export function setMiniHook(f: (shown: boolean) => void) { miniHook = f }
/** The clock the player shows (h:mm:ss or m:ss). */
export { clock };

const CSS = `
#recMini{position:fixed;right:calc(var(--safe-r) + 12px);z-index:52;display:flex;align-items:center;gap:6px;width:min(460px,calc(var(--safe-w) - 24px));
  background:var(--bg);color:var(--ink);border:1px solid var(--line);border-radius:14px;box-shadow:0 10px 34px rgba(0,0,0,.2);padding:6px 8px 12px}
#recMini [data-pitch]{max-width:108px;min-height:44px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;display:block}
@media(max-width:500px){#recMini [data-pitch]{max-width:80px}}
#recMini :is([data-m=back],[data-m=fwd]){display:inline-flex;align-items:center;gap:2px}#recMini :is([data-m=back],[data-m=fwd]) small{font-size:11px;font-weight:700;font-variant-numeric:tabular-nums}
#recMini .rmt{flex:1;display:grid;color:inherit;text-decoration:none;line-height:1.25;overflow:hidden}
#recMini .rmt b,#recMini .rmt span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#recMini .rmt span{font-variant-numeric:tabular-nums}
#recMini .vc .vc-b{border:0;background:none;color:var(--mut)}#recMini .vc .vc-b:hover{color:var(--ink)}
#recMini a.rmt:hover b{text-decoration:underline}#recMini .rmvia{color:var(--accent-text);font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.03em}
#recMini .rmp{display:block;white-space:nowrap;overflow:hidden}#recMini .rmp .tpills{flex-wrap:nowrap;margin-top:1px}#recMini button{min-height:34px;padding:0 8px}#recMini .rmx{border:0;background:none;color:var(--mut)}

@media (max-width:700px){#recMini{right:calc(8px + var(--safe-r));width:calc(var(--safe-w) - 16px)}#recMini .vc{display:none}
  #recMini{gap:4px}#recMini button{min-width:40px;min-height:40px;padding:0 6px}}
@media(max-width:350px){#recMini :is([data-m=back],[data-m=fwd]){display:none}}
#recMini[data-offer]{display:grid;gap:2px;padding:4px 6px}
#recMini .rmo{display:flex;align-items:center;gap:4px;min-width:0}
#recMini .rmo .rmgo{flex:1;min-width:0;min-height:44px;display:flex;align-items:center;gap:10px;justify-content:flex-start;text-align:left;border:0;background:none;color:inherit;padding:2px 6px;border-radius:10px}
#recMini .rmo .rmgo:hover{background:var(--card)}
#recMini .rmo .rmgo>.ic{flex:none;width:32px;height:32px;padding:7px;border-radius:50%;background:var(--action);color:#fff}
#recMini .rmo .rmgo>span{display:grid;min-width:0;line-height:1.25}
#recMini .rmo .rmgo b,#recMini .rmo .rmgo small{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#recMini .rmo .rmgo b{font-variant-numeric:tabular-nums}#recMini .rmo .rmgo small{color:var(--mut);font-size:13px}
#recMini .rmo .rmx{min-width:44px;min-height:44px}
@media print{#recMini{display:none!important}}`;

export function initPlayer() {
  initPitch(); initAudioClick();
  au = document.createElement('audio');
  au.id = 'recAudio'; au.preload = 'metadata';
  document.body.append(au);
  manage(au); // the listening volume
  const mini = Object.assign(document.createElement('div'), { id: 'recMini', hidden: true });
  mini.setAttribute('role', 'region'); mini.setAttribute('aria-label', uiText('uiOpnames.opnameSpeelt'));
  document.body.append(mini);
  document.head.append(Object.assign(document.createElement('style'), { id: 'recMiniCss', textContent: CSS }));
  mini.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-m]');
    if (!b) return;
    const m = b.dataset.m;
    if (m?.startsWith('resume')) { offer?.tap(m); return }
    if (m === 'open') return; // an in-app link: the router opens the recording, the player keeps playing
    if (m === 'play') toggle();
    if (m === 'back') skipBy(-15); // one skip size in every recording player (±15)
    if (m === 'fwd') skipBy(15);
    if (m === 'x') closePlayer();
    if (m === 'qprev') queueStep(-1);
    if (m === 'qnext') queueStep(1);
  });
  bindAudio(au);
  mediaActions();
}

/** Ignore delayed events from the previous clock after changing sources. */
function bindAudio(el: HTMLAudioElement) {
  el.addEventListener('play', () => {
    // A native media key or late play() resolution may target a retired element.
    if (el !== au || !rec || follow || playbackOwner() !== (preview ? 'preview' : 'recording')) el.pause();
  });
  const bind = (type: string, f: () => void) => el.addEventListener(type, () => { if (el === au && !follow) f() });
  bind('error', () => {
    if (el.error && rec?.release) {
      if (!queueStep(1)) closePlayer();
      toast(pubText('publish.unavailable'));
      return;
    }
    if (el.error && preview) { closePlayer(); toast(uiText('uiOpnames.ditFragmentIsNietBeschikbaar')); return }
    if (el.error && singleFile(preset)) partsFailed();
  });
  bind('ended', () => { if (qi >= 0) queueStep(1) });
  for (const ev of ['play', 'pause', 'ended']) bind(ev, () => {
    if (!rec) return;
    if (ev === 'play') started = true;
    if (ev !== 'play' && shuttleRate) { shuttleRate = null; au.playbackRate = speed } // a pause ends the shuttle
    if ('mediaSession' in navigator) navigator.mediaSession.playbackState = au.paused ? 'paused' : 'playing';
    emit('state'); drawMini(); frame(); mediaPosition();
    setDoing('listen', !au.paused); // presence: "Anna luistert"
  });
  bind('timeupdate', tick);
  bind('seeked', mediaPosition);
  bind('ratechange', mediaPosition);
  bind('loadedmetadata', () => { if (pending !== null) seekAudio(pending); refreshClick(); emit('tick'); mediaPosition() });
}
