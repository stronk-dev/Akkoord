import { t as uiText, uiAttribute } from './i18n.ts';
// A pulse follows the currently authorised player. It reads the same
// playable seconds as the waveform and never moves or resamples the music.
import { formDialog, on, owner } from './core.ts';
import { cueMeter, markedClick, type CueAt } from '../song/rhythm.ts';
import { audio, click, visualTrack, getVolume, setVolume } from './metronome.ts';
import { clampBpm, tapTempo, type Meter } from '../music/beat.ts';
import { pulseRange, schedulePulse, type Pulse, type Window } from '../music/clickgrid.ts';

export interface ClickSource {
  audio: HTMLAudioElement;
  key: string;
  recording?: number;
  bpm?: number | null;
  meter?: Meter;
  cue?: CueAt;
  time(): number;
  start(): number;
  end(): number;
  toggle(): void;
  edges: number[];
}
interface Session {
  src: ClickSource;
  member: string;
  pulse: Pulse;
  active: boolean;
  tapped: number[];
  interrupted: boolean;
  events: AbortController;
}
let current: Session | null = null;
let dialog: HTMLDialogElement | null = null;
let timer = 0, cursor: Window | undefined;
const nodes = new Set<OscillatorNode>();

const visuals = visualTrack();
function cancelNotes() {
  visuals.stop();
  for (const n of nodes) n.disconnect();
  nodes.clear();
  cursor = undefined;
}
function stop() {
  clearInterval(timer); timer = 0;
  cancelNotes();
}
function pump() {
  const s = current;
  if (!s || !s.active || s.member !== owner() || document.hidden) { stop(); return }
  const { audio: el } = s.src;
  if (el.paused || el.ended || el.seeking || el.readyState < 3) { stop(); return }
  const position = s.src.time();
  const zone = pulseRange(s.pulse.anchor, s.src.edges);
  if (position < zone.start || position >= zone.end) {
    stop();
    s.active = false; s.interrupted = true; s.tapped = [];
    paint();
    return;
  }
  const ctx = audio();
  if (ctx.state !== 'running') { cancelNotes(); return }
  const clock = ctx.currentTime;
  const slot = schedulePulse({...s.pulse, meter: cueMeter(s.pulse.meter, s.src.cue)}, {
    position, start: Math.max(zone.start, s.src.start()), end: Math.min(zone.end, s.src.end()), rate: el.playbackRate, clock,
  }, cursor);
  if (!slot) { cancelNotes(); return }
  if (slot.jump) cancelNotes();
  cursor = slot.cursor;
  for (const b of slot.beats) {
    const time = position + (b.at - clock) * el.playbackRate;
    const {mark, visible, strike, silent} = markedClick(s.src.cue, time, b.sub, s.pulse.meter, s.pulse.bpm);
    if (silent) continue;
    const n = click(b.at, b.accent || s.pulse.accent && strike, b.sub);
    if (visible) visuals.add(b.at, { beat: b.beat, accent: b.accent, meter: s.pulse.meter, mark });
    nodes.add(n);
    n.onended = () => nodes.delete(n);
  }
}
function start() {
  const s = current;
  if (!s?.active || timer || document.hidden || s.src.audio.paused) return;
  timer = window.setInterval(pump, 25);
  pump();
}

function defaults(src: ClickSource): Pulse {
  return { bpm: src.bpm ?? 100, offsetMs: 0, meter: src.meter ?? { beats: 4, unit: 4 }, accent: false, anchor: 0 };
}
export function setAudioClick(src: ClickSource | null) {
  if (typeof AudioContext === 'undefined') src = null;
  const same = current && src && src.key === current.src.key && current.member === owner();
  if (same && current && src && current.src.audio === src.audio) {
    current.src = src;
    // A changed loop end invalidates lookahead, not the chosen phase.
    if (cursor && src.end() < cursor.through) cancelNotes();
    return;
  }
  stop();
  current?.events.abort();
  closeDialog();
  current = src ? {
    src, member: owner(), events: new AbortController(), tapped: [],
    pulse: same && current ? current.pulse : defaults(src),
    active: !!same && !!current?.active, interrupted: false,
  } : null;
  if (current) {
    const s = current;
    const listen = (event: string, f: () => void) => s.src.audio.addEventListener(event, f, {signal:s.events.signal});
    for (const event of ['pause','waiting','seeking','ended','emptied']) {
      listen(event, () => { stop(); s.tapped = []; paint() });
    }
    for (const event of ['playing','seeked','canplay','ratechange']) {
      listen(event, () => { if (event === 'ratechange') stop(); start(); paint() });
    }
    listen('error', () => setAudioClick(null));
    start();
  }
  paint();
}

function caption(s: Session) {
  return s.active ? `${uiText('uiOpnames.klik')} ` + s.pulse.bpm : s.interrupted ? uiText('uiOpnames.opnieuwTikken') : uiText('landing.laneClick');
}
// Arm only the current authorised audio clock. Choosing another part,
// song or device must not start a click on unrelated playback.
export function practiceClick(audio: HTMLAudioElement, bpm: number, anchor: number) {
  const s = current;
  if (!s || s.src.audio !== audio || s.member !== owner()) return;
  stop();
  s.pulse = { ...defaults(s.src), bpm: clampBpm(bpm), anchor };
  s.active = true;
  s.interrupted = false;
  start(); paint(true);
}

export const hasAudioClick = () => current != null;
/** The click's state for a menu entry (the session player's ⋯, S54): its caption and whether it ticks. */
export const audioClickState = () => current ? { label: caption(current), on: current.active } : null;
/** Open the click's panel from a menu (the session player's ⋯). */
export function openAudioClick() { if (current && !dialog) openDialog(current) }
export function audioClickSlot(recording?: number) {
  const s = !recording || recording === current?.src.recording ? current : null;
  return `<button type="button" class="sm" data-audio-click="${recording ?? ''}" aria-haspopup="dialog" aria-label="${uiAttribute('uiOpnames.klikBijDeOpname')}"${s ? '' : ' hidden'}>${s ? caption(s) : ''}</button>`;
}
function paint(tempoChosen = false) {
  document.querySelectorAll<HTMLButtonElement>('[data-audio-click]').forEach(b => {
    b.hidden = !current || !!b.dataset.audioClick && +b.dataset.audioClick !== current.src.recording;
    b.textContent = current && !b.hidden ? caption(current) : '';
    b.classList.toggle('on', !!current?.active);
  });
  const s = current;
  if (!dialog || !s) return;
  const p = s.pulse;
  const get = <T extends HTMLElement>(id: string) => dialog!.querySelector<T>('#ac'+id)!;
  const bpm = get<HTMLInputElement>('Bpm');
  // A tempo action is authoritative even when tapping the button leaves
  // focus in the number field. Playback updates still preserve typed input.
  if (tempoChosen || document.activeElement !== bpm) bpm.value = String(p.bpm);
  get<HTMLSelectElement>('Beats').value = String(p.meter.beats);
  get<HTMLInputElement>('Offset').value = String(p.offsetMs);
  get('Shift').textContent = p.offsetMs === 0 ? '0 ms' : Math.abs(p.offsetMs) + ' ms ' + (p.offsetMs < 0 ? 'eerder' : 'later');
  get('Play').textContent = s.src.audio.paused ? uiText('context.play') : uiText('learn.pause');
  get(uiText('firstday.status')).textContent = s.interrupted ? uiText('uiOpnames.nieuwFragmentTikOpnieuwMee') :
    s.active ? `${s.src.audio.paused ? uiText('uiOpnames.klaar') : uiText('uiOpnames.klikAan')} · ${p.bpm} bpm${p.accent ? ` · ${uiText('audioClick.accentOne')}` : ''}` :
    s.src.bpm === p.bpm ? uiText('uiOpnames.starttempoUitHetLiedjeOf') :
    uiText('uiOpnames.klikUitTikOpEen');
  get<HTMLButtonElement>(uiText('uiOpnames.stop')).disabled = !s.active;
  get<HTMLButtonElement>('Half').disabled = p.bpm < 60;
  get<HTMLButtonElement>('Double').disabled = p.bpm > 150;
  get<HTMLInputElement>('Volume').value = String(getVolume());
}
function closeDialog() {
  const box = dialog; dialog = null;
  box?.close(); box?.remove();
}
function openDialog(s: Session) {
  const { dialog: box, show: showPanel } = formDialog('panel');
  dialog = box;
  box.id = 'audioClick'; box.className = 'dlg'; box.setAttribute('aria-labelledby','acTitle');
  box.innerHTML = `<header><h2 id="acTitle">${uiText('uiOpnames.klikBijDeOpname')}</h2><button class="sm" id="acClose" aria-label="${uiAttribute('firstcard.close')}">${uiText('firstcard.close')}</button></header>
   <div class="acBody">
    <p class="small">${uiText('uiOpnames.alleenVoorJouTikMinstens')}</p>
    <div class="acRow"><button id="acPlay"></button><button class="pri" id="acTap">${uiText('uiOpnames.tikMee')}</button><button id="acStop">${uiText('uiOpnames.klikUit')}</button></div>
    <output id="acStatus" aria-live="polite"></output>
    <div class="acRow"><label>${uiText('uiOpnames.tempo')} <input id="acBpm" type="number" inputmode="decimal" min="30" max="300" step="any"> bpm</label>
      <button id="acHalf" aria-label="${uiAttribute('uiOpnames.halveerHetTempo')}">½</button><button id="acDouble" aria-label="${uiAttribute('uiOpnames.verdubbelHetTempo')}">2×</button></div>
    <div class="acRow"><button id="acOne">${uiText('uiOpnames.ditIsTel1')}</button>
      <label>${uiText('uiOpnames.tellenPerMaat')} <select id="acBeats">${Array.from({ length: 16 }, (_,i) => `<option>${i+1}</option>`).join('')}</select></label></div>
    <label>${uiText('uiOpnames.verschuiving')} <b id="acShift"></b><input type="range" id="acOffset" min="-500" max="500" step="5"></label>
    <label>${uiText('uiOpnames.klikvolume')}<input type="range" id="acVolume" min="0" max="1" step="0.05"></label>
    <button class="sm" id="acReset">${uiText('uiOpnames.klikHerstellen')}</button>
   </div>`;
  document.body.append(box);
  const mark = (accent: boolean) => {
    audio(); // unlock in the user's gesture, even when playback is paused
    const t = s.src.time();
    if (accent || !s.active || s.src.audio.paused || t <= s.pulse.anchor || t-s.pulse.anchor > 2) s.tapped = [];
    if (!accent) {
      s.tapped = [...s.tapped.slice(-8), t];
      s.pulse.bpm = tapTempo(s.tapped) ?? s.pulse.bpm;
    }
    s.pulse.anchor = t; s.pulse.accent = accent;
    s.active = true; s.interrupted = false;
  };
  box.onclick = e => {
    const id = (e.target as HTMLElement).closest('button')?.id;
    if (!id) return;
    if (id === 'acClose') { closeDialog(); return }
    if (id === 'acPlay') { s.src.toggle(); return }
    if (id === 'acTap' || id === 'acOne') mark(id === 'acOne');
    else {
      s.tapped = [];
      if (id === 'acReset' || id === 'acStop') {
        s.active = false; s.interrupted = false;
        if (id === 'acReset') s.pulse = defaults(s.src);
      } else s.pulse.bpm = clampBpm(s.pulse.bpm * (id === 'acHalf' ? 0.5 : 2));
    }
    stop(); start(); paint(id !== 'acStop');
  };
  box.oninput = e => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'acOffset') { s.pulse.offsetMs = +input.value; cancelNotes(); paint() }
    if (input.id === 'acVolume') {
      setVolume(+input.value);
      const volume = document.querySelector<HTMLInputElement>('#dkVol');
      if (volume) volume.value = input.value;
    }
  };
  box.onchange = e => {
    const input = e.target as HTMLInputElement;
    if (input.id === 'acBeats') {
      s.pulse.meter = { ...s.pulse.meter, groups: undefined, beats: +input.value };
      cancelNotes(); paint(); return;
    }
    if (input.id !== 'acBpm') return;
    if (input.value && input.validity.valid) s.pulse.bpm = +input.value;
    input.value = String(s.pulse.bpm);
    s.tapped = []; stop(); start(); paint();
  };
  paint(); showPanel({head:box.querySelector('header')!,focusHeading:true,onDismiss:closeDialog});
}

export function initAudioClick() {
  document.head.append(Object.assign(document.createElement('style'), {textContent:`
    #audioClick{inset:calc(var(--safe-y) + 10px) calc(var(--safe-r) + 10px) calc(var(--safe-end) + 10px) calc(var(--safe-l) + 10px);margin:auto;width:min(410px,calc(var(--safe-w) - 20px));max-height:calc(var(--safe-h) - 20px);padding:0;overflow:hidden}
    #audioClick[open]{display:flex;flex-direction:column}
    #audioClick header,#audioClick .acRow,#audioClick label{display:flex;align-items:center;gap:8px;justify-content:space-between}
    #audioClick header{padding:10px 14px;flex:none;border-bottom:1px solid var(--line)}
    #audioClick h2{margin:0;font-size:19px}
    #audioClick p{margin:0}
    #audioClick .acBody{display:grid;gap:14px;overflow:auto;overscroll-behavior:contain;padding:16px}
    #audioClick .acRow,#audioClick label{flex-wrap:wrap}
    #audioClick .acRow>*{flex:auto}
    #audioClick output{font-weight:600;color:var(--accent-text)}
    #audioClick :is(input,button,select){min-height:44px}
    #audioClick #acBeats{width:auto}
    #audioClick #acBpm{width:80px;text-align:center;font-size:16px}
    #audioClick input[type=range]{width:100%;margin:0;accent-color:var(--acc)}
    #audioClick #acTap{touch-action:manipulation}
  `}));
  document.addEventListener('click', e => {
    if (current && !dialog && (e.target as HTMLElement).closest('[data-audio-click]:not([hidden])')) openDialog(current);
  }, true);
  document.addEventListener('visibilitychange', () => document.hidden ? stop() : start());
  on('me', () => { if (current && current.member !== owner()) setAudioClick(null) });
}
