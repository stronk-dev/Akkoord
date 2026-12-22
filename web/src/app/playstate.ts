import { t as uiText, uiAttribute } from './i18n.ts';
// One active sink for the recording player and Meespelen. The chart and
// the set entry carry sounding steps. Capo only affects chord shapes.
import { api, esc, full, load, on, owner, removeStored, store } from './core.ts';
import { resolvePlay, fmtCents, CENTS_MAX, type PlayInput } from '../music/playsettings.ts';
import { drawMixSheet, mixStyle, type MixControls } from './toonmix.ts';
import { PRESETS } from '../music/parts.ts';
import { practiceMix } from '../music/practicemix.ts';
import { onLive, onLiveOpen } from './live.ts';
import { connectPitch, disconnect, resetPitch, readTuning, writeTuning, tuningPath, type Tuning } from './pitch.ts';

export function playbackPrefs(song?:number, recording?:number) {
  const member=owner();
  return practiceMix({load,store:(key,v)=>member===owner() && store(key,v),removeStored},member,song,recording);
}

export interface PlayKey {
  song?: number;
  occurrence?: string;
  transpose?: number; // zero is a set key too
  semis?: number; // unsaved changes on the open chart beat a delayed GET
  stage?: number;
}
interface Target extends PlayKey {
  audio?: HTMLAudioElement;
  base?: string;
  title: string;
  controls(): MixControls;
  setKey?(n: number): void;
  /** When the source cannot slow down or shift (an embed, a player elsewhere): the
   *  song's own recording to play instead (a take or a track id), or 'file' when
   *  the band has none (E42). */
  alt?: { id: string; label: string; run(): void };
  match?(): void;
  matching?: boolean;
  recording: number;
  key: string;
  context: PlayInput['context'];
  source: PlayInput['source'];
}
export interface Session extends Target {
  member: string;
  override?: number;
  original: boolean;
  tuning?: Tuning;
  mine: number | null; // this member's own correction on this device
  preview?: number; // a correction being auditioned (the band's or my own)
  unavailable: boolean;
  failed: boolean;
  loading: boolean;
  saving?: boolean;
}
let current: Session | null = null;
let dialog: HTMLDialogElement | null = null;
let request = 0;
const signed = (n: number) => (n > 0 ? '+' : '') + n;
const tunePref = (t: Session) => 'akkoord.tune.' + t.member + '.' + t.recording;

function playInput(t: Session): PlayInput {
  return {
    base: t.base, context: t.context, source: t.source, original: t.original, keepOctave: t.override != null,
    recording: t.recording ? { band: t.preview ?? t.tuning?.cents ?? 0, mine: t.preview != null ? null : t.mine } : null,
    entry: t.transpose == null ? null : { transpose: t.transpose }, stage: t.override != null && t.transpose != null ? t.override : t.stage,
    member: { semis: t.override ?? t.semis ?? 0 },
  };
}
const cents = (t: Session) => resolvePlay(playInput(t)).audio.cents ?? 0;

async function apply(t: Session) {
  if (!t.audio) { update(); return }
  const offset = cents(t);
  t.failed = false; t.loading = !!offset;
  await connectPitch(t.audio, offset, () => {
    if (current !== t) return;
    disconnect();
    t.failed = true; t.loading = false; update();
  });
  if (current === t) { t.loading = false; update() }
}

async function refresh(t: Session) {
  if (!t.recording || !t.member || !full() || t.saving) return;
  const n = ++request;
  const r = await readTuning(t.recording);
  if (current !== t || n !== request || t.member !== owner()) return;
  if (!r.ok) {
    t.unavailable = true;
    if ([401,403,404].includes(r.status)) {
      dismiss();
      t.tuning = undefined;
      void apply(t);
    }
    if (dialog && t.preview == null) draw(t);
    update();
    return;
  }
  // An open tuning edit keeps its original base. The save will report any
  // conflict and offer an explicit retry against the latest snapshot.
  if (dialog && t.preview != null) return;
  t.unavailable = false;
  t.tuning = r.j;
  void apply(t);
  if (dialog) draw(t);
}


// A standalone take may have no chart open. For a known song, read the
// member's existing view. Never apply a late response to the next item.
async function readView(t: Session) {
  if (!t.song || t.transpose != null || t.context !== 'recording' || !t.member || !full()) return;
  const r = await api<{semis:number}>('GET', `/api/songs/${t.song}/myview`, undefined, true);
  if (!r.ok || current !== t || t.member !== owner()) return;
  t.semis = r.j.semis;
  void apply(t);
  if (dialog && t.preview == null) draw(t);
}

export function registerSink(target: Target | null) {
  const prev = current;
  if (!prev && !target) return;
  const member = owner();
  const same = !!target && !!prev && (!!target.key || target.audio === prev.audio) && member === prev.member &&
    prev.key === target.key && prev.recording === target.recording && prev.song === target.song &&
    prev.occurrence === target.occurrence && prev.context === target.context && prev.transpose === target.transpose;
  if (same && prev.audio === target.audio && prev.source === target.source) {
    const changed = prev.stage !== target.stage || target.context !== 'recording' && prev.semis !== target.semis;
    if (target.context === 'recording') target.semis = prev.semis;
    Object.assign(prev, target);
    if (changed) { prev.original = false; void apply(prev); draw(prev) }
    else update();
    return;
  }
  if (!same) dismiss();
  prev?.audio?.removeEventListener('seeking', resetPitch);
  disconnect();
  current = null;
  if (!target) { update(); return }
  const t: Session = { ...target, member, original: false, mine: null, unavailable: false, failed: false, loading: false };
  current = t;
  if (target.recording) {
    const mine = load<unknown>(tunePref(t), null);
    if (Number.isInteger(mine) && Math.abs(mine as number) <= CENTS_MAX) t.mine = mine as number;
  }
  if (same) {
    t.override = prev.override; t.original = prev.original; t.preview = prev.preview;
  }
  if (prev?.recording === t.recording && prev.member === member) t.tuning = prev.tuning;
  t.audio?.addEventListener('seeking', resetPitch);
  if (dialog) draw(t);
  void apply(t);
  if (t.semis == null) void readView(t);
  if (!same || !t.tuning) void refresh(t);
}

function caption(t: Session) {
  if (t.failed) return uiText('uiOpnames.origineelGeenToonregeling');
  if (t.loading) return uiText('uiOpnames.toonLaden');
  const c = t.controls();
  const provider = t.source === 'youtube' ? 'YouTube' : t.source === 'spotify' ? 'Spotify' : '';
  return [resolvePlay(playInput(t)).chip || (provider ? provider + ' · origineel' : ''),
    c.preset && c.preset !== 'all' ? PRESETS[c.preset] : '', c.speed !== 1 ? Math.round(c.speed * 100) + '%' : ''].filter(Boolean).join(' · ') || uiText('uiOpnames.toonEnMix');
}
// An open recording can differ from the one that is still playing.
export function pitchSlot(recording?: number) {
  const target = !recording || recording === current?.recording ? current : null;
  return `<button type="button" class="sm" data-pitch="${recording ?? ''}" aria-haspopup="dialog" aria-label="${uiAttribute('uiOpnames.toonEnMix')}"${target ? '' : ' hidden'}>${target ? esc(caption(target)) : ''}</button>`;
}
function update() {
  document.querySelectorAll<HTMLButtonElement>('[data-pitch]').forEach(b => {
    b.hidden = !current || b.closest('#stageSrc') != null && current.context !== 'podium' || !!b.dataset.pitch && +b.dataset.pitch !== current.recording;
    const value = current && !b.hidden ? caption(current) : '';
    if (b.textContent !== value) b.textContent = value;
    b.title = value === uiText('uiOpnames.toonEnMix') ? value : uiText('uiOpnames.toonEnMix') + ' · ' + value;
  });
  const result = dialog?.querySelector('[data-heard]');
  if (result && current) result.textContent = current.failed ? uiText('uiOpnames.toonregelingNietBeschikbaarJeHoort') :
    current.loading ? uiText('uiOpnames.toonregelingLaden') : cents(current) ? `${uiText('uiOpnames.jeHoort')} ` + signed(cents(current)) + ' cent.' : uiText('uiOpnames.jeHoortDeOrigineleToonhoogte');
}
function dismiss() {
  if (!dialog) return;
  const box = dialog; dialog = null;
  box.close(); box.remove();
  if (current && current.preview != null) {
    current.preview = undefined; void apply(current); void refresh(current);
  }
}
async function saveBand(t: Session) {
  if (!dialog || current !== t || !t.tuning?.writable || t.preview == null || t.saving) return;
  const n = ++request;
  t.saving = true;
  dialog.querySelectorAll<HTMLButtonElement | HTMLInputElement | HTMLSelectElement>('[data-save-cents],[data-cents],[data-cent-semis],[data-fine]').forEach(el => { el.disabled = true });
  const r = await writeTuning(t.recording, t.tuning, t.preview);
  t.saving = false;
  if (current !== t || request !== n) return;
  if (r.ok || r.status === 409) {
    if (r.ok) t.preview = undefined;
    t.tuning = r.j;
    void apply(t);
    draw(t, r.ok ? uiText('uiOpnames.stemmingOpgeslagenVoorDezeOpname') : `${uiText('uiOpnames.deStemmingIsIntussenGewijzigd')} ` + (fmtCents(r.j.cents) || '0 ct') + uiText('uiOpnames.controleerJeVoorstelVoordatJe'));
  } else {
    draw(t, uiText('uiOpnames.opslaanLukteNietJeVoorstel'));
  }
}
function saveMine(t: Session) {
  if (!dialog || current !== t || t.preview == null) return;
  if (!store(tunePref(t), t.preview)) { draw(t, uiText('uiOpnames.opslaanOpDitApparaatLukte')); return }
  t.mine = t.preview; t.preview = undefined;
  void apply(t);
  draw(t, uiText('uiOpnames.opgeslagenAlleenVoorJouOp'));
}
function clearMine(t: Session) {
  removeStored(tunePref(t));
  t.mine = null; t.preview = undefined;
  void apply(t);
  draw(t, uiText('uiOpnames.jeEigenCorrectieIsGewist'));
}
function draw(t: Session, message = '') {
  if (!dialog || current !== t) return;
  drawMixSheet(dialog, t, resolvePlay(playInput(t)), {
    dismiss, saveBand, saveMine, clearMine, update, draw, apply,
  }, message);
}

export function redrawMixSheet() {
  update();
  if (current && dialog) draw(current);
}

export function initPitch() {
  removeStored('akkoord.rec.speed'); // global, no song or member attribution
  mixStyle();
  document.addEventListener('click', e => {
    if (!(e.target as HTMLElement).closest('[data-pitch]:not([hidden])') || !current || dialog) return;
    dialog = document.createElement('dialog');
    dialog.id = 'pitchDialog'; dialog.className = 'dlg'; dialog.setAttribute('aria-labelledby', 'pitchHeading');
    dialog.oncancel = e => { e.preventDefault(); dismiss() };
    (document.fullscreenElement ?? document.body).append(dialog);
    draw(current); dialog.showModal();
  }, true);
  const recheck = () => { if (current) void refresh(current) };
  onLiveOpen(recheck);
  onLive(e => { if (current?.recording && e.path === tuningPath(current.recording)) recheck() });
  on('me', () => { if (current && (current.member !== owner() || !full())) registerSink(null) });
}
