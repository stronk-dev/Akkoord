// Tuning is a revision on the audio. A personal key, a personal correction
// ("Alleen voor mij") and bypass are local. What plays is worked out by the
// one rule in music/playsettings.ts, so the chip and the speaker agree.
// The rest of the player owns time, speed, looping, stems and source access.
import { api, esc, full, load, on, owner, removeStored, store } from './core.ts';
import { resolvePlay, splitCents, joinCents, fmtCents, CENTS_MAX, type PlayInput } from '../music/playsettings.ts';
import { fmtSteps } from '../song/chord.ts';
import { onLive, onLiveOpen } from './live.ts';
import { listenCtx, listenResume, mediaNode, pitchOutput } from './listen.ts';

interface Tuning { audio_rev: number; rev: number; cents: number; writable: boolean }
interface Target {
  audio: HTMLAudioElement;
  recording: number; // 0 for local files and independently recorded stem groups
  gig?: number;
  key: string;
}
interface Session extends Target {
  member: string;
  steps: number;
  original: boolean;
  touched: boolean; // the member picked these steps: keep the octave they asked for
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
let processor: AudioWorkletNode | null = null;
let moduleReady: Promise<void> | null = null;
let serial = 0, request = 0;
const signed = (n: number) => (n > 0 ? '+' : '') + n;
const pref = (t: Session) => 'akkoord.pitch.' + t.member + '.' + t.key;
const tunePref = (t: Session) => 'akkoord.tune.' + t.member + '.' + t.recording;
// The existing targets carry the moment as `gig` (setlist entry, Podium);
// a change in this dialog on top of it is the screen's own ±.
function playInput(t: Session): PlayInput {
  const gig = t.gig != null;
  return {
    context: gig ? 'setlist' : 'recording', source: 'audio', original: t.original, keepOctave: t.touched,
    recording: t.recording ? { band: t.preview ?? t.tuning?.cents ?? 0, mine: t.preview != null ? null : t.mine } : null,
    entry: gig ? { transpose: t.gig! } : null, stage: gig ? t.steps - t.gig! : 0, member: { semis: gig ? 0 : t.steps },
  };
}
const cents = (t: Session) => resolvePlay(playInput(t)).audio.cents ?? 0;
// What the correction editor starts from: an open preview, else what this member hears.
const heardCorrection = (t: Session) => t.preview ?? t.mine ?? t.tuning?.cents ?? 0;
const url = (t: Session) => '/api/recordings/' + t.recording + '/tuning';
const reset = () => processor?.port.postMessage('reset');

function disconnect() {
  serial++;
  pitchOutput(null);
  if (processor) {
    processor.port.postMessage(null);
    processor.onprocessorerror = null;
    processor = null;
  }
}
function failed(t: Session) {
  if (current !== t) return;
  disconnect();
  t.failed = true; t.loading = false; update();
}
async function apply(t: Session) {
  const offset = cents(t);
  const id = ++serial;
  t.failed = false; t.loading = false;
  if (!offset) { disconnect(); update(); return }
  if (processor) { processor.port.postMessage(offset); update(); return }
  const ctx = listenCtx();
  const src = document.querySelector<HTMLMetaElement>('meta[name=akkoord-pitch]')?.content;
  if (!src || !ctx?.audioWorklet) { failed(t); return }
  t.loading = true; update();
  listenResume();
  try {
    moduleReady ??= ctx.audioWorklet.addModule(src).catch(err => { moduleReady = null; throw err });
    await moduleReady;
    if (id !== serial || current !== t) return;
    if (!mediaNode(t.audio)) { failed(t); return }
    processor = new AudioWorkletNode(ctx, 'akkoord-pitch', { outputChannelCount: [2] });
    processor.onprocessorerror = () => failed(t);
    processor.port.postMessage(offset);
    pitchOutput(processor);
    t.loading = false;
    update();
  } catch { if (id === serial) failed(t) }
}

async function refresh(t: Session) {
  if (!t.recording || !t.member || !full() || t.saving) return;
  const n = ++request;
  const r = await api<Tuning>('GET', url(t), undefined, true);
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

export function setPitchTarget(target: Target | null) {
  // Two stage shifts can add up to more than an octave. Keep the requested
  // key while staying in the range of the practice control.
  if (target?.gig != null && Math.abs(target.gig) > 12) target = { ...target, gig: target.gig % 12 };
  const prev = current;
  if (!prev && !target) return;
  const member = owner();
  const same = !!target && !!prev && (!!target.key || target.audio === prev.audio) && member === prev.member && prev.key === target.key &&
    prev.gig === target.gig && prev.recording === target.recording;
  if (same && prev.audio === target.audio) return;
  dismiss();
  prev?.audio.removeEventListener('seeking', reset);
  disconnect();
  current = null;
  if (!target) { update(); return }
  const t = current = { ...target, member, steps: target.gig ?? 0, original: false, touched: false, mine: null,
    unavailable: false, failed: false, loading: false } as Session;
  if (target.recording) {
    const mine = load<unknown>(tunePref(t), null);
    if (Number.isInteger(mine) && Math.abs(mine as number) <= CENTS_MAX) t.mine = mine as number;
  }
  if (same) {
    t.steps = prev.steps; t.original = prev.original; t.tuning = prev.tuning; t.touched = prev.touched;
  } else if (target.gig == null && target.key) {
    const saved = load(pref(t), 0);
    if (Number.isInteger(saved) && Math.abs(saved) <= 12) { t.steps = saved; t.touched = true }
  }
  t.audio.addEventListener('seeking', reset);
  void apply(t);
  if (!same || !t.tuning) void refresh(t);
}

function caption(t: Session) {
  if (t.failed) return 'Origineel · geen toonregeling';
  if (t.loading) return 'Toon laden…';
  return resolvePlay(playInput(t)).chip || 'Toonhoogte';
}
// An open recording can differ from the one that is still playing.
export function pitchSlot(recording?: number) {
  const target = !recording || recording === current?.recording ? current : null;
  return `<button type="button" class="sm" data-pitch="${recording ?? ''}" aria-haspopup="dialog" aria-label="Toonhoogte en stemming"${target ? '' : ' hidden'}>${target ? caption(target) : ''}</button>`;
}
function update() {
  document.querySelectorAll<HTMLButtonElement>('[data-pitch]').forEach(b => {
    b.hidden = !current || !!b.dataset.pitch && +b.dataset.pitch !== current.recording;
    b.textContent = current && !b.hidden ? caption(current) : '';
  });
  const result = dialog?.querySelector('output');
  if (result && current) result.textContent = current.failed ? 'Toonregeling niet beschikbaar. Je hoort het origineel.' :
    current.loading ? 'Toonregeling laden…' : cents(current) ? 'Je hoort ' + signed(cents(current)) + ' cent.' : 'Je hoort de originele toonhoogte.';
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
  const r = await api<Tuning>('PUT', url(t), { audio_rev:t.tuning.audio_rev, rev:t.tuning.rev, cents:t.preview }, true);
  t.saving = false;
  if (current !== t || request !== n) return;
  if (r.ok || r.status === 409) {
    if (r.ok) t.preview = undefined;
    t.tuning = r.j;
    void apply(t);
    draw(t, r.ok ? 'Stemming opgeslagen voor deze opname.' : 'De stemming is intussen gewijzigd naar ' + (fmtCents(r.j.cents) || '0 ct') + '. Controleer je voorstel voordat je opnieuw opslaat.');
  } else {
    draw(t, 'Opslaan lukte niet. Je voorstel is nog niet gedeeld.');
  }
}
function saveMine(t: Session) {
  if (!dialog || current !== t || t.preview == null) return;
  if (!store(tunePref(t), t.preview)) { draw(t, 'Opslaan op dit apparaat lukte niet.'); return }
  t.mine = t.preview; t.preview = undefined;
  void apply(t);
  draw(t, 'Opgeslagen alleen voor jou, op dit apparaat.');
}
function clearMine(t: Session) {
  removeStored(tunePref(t));
  t.mine = null; t.preview = undefined;
  void apply(t);
  draw(t, 'Je eigen correctie is gewist. Je hoort de stemming van de band.');
}
function draw(t: Session, message = '') {
  if (!dialog) return;
  const { semis, fine } = splitCents(heardCorrection(t));
  const range = (n: number, sel: number) => Array.from({length:2*n+1}, (_,i) => `<option value="${i-n}"${i-n === sel ? ' selected' : ''}>${fmtSteps(i-n) || '±0'}</option>`).join('');
  const band = t.tuning?.cents ?? 0, writable = !!t.tuning?.writable;
  // Saving for the band compares with the band's value; my own with what I hear now.
  const unchanged = t.preview == null || t.preview === (writable ? band : t.mine ?? band);
  dialog.innerHTML = `<header><h2 id="pitchHeading">Toonhoogte</h2><button class="sm" data-close-pitch>Sluiten</button></header>
    <output aria-live="polite"></output>
    <label>Voor mij · tonen <select data-steps>${range(12, t.steps)}</select></label>
    <div class="row"><button class="sm" data-original aria-pressed="${t.original}">Origineel</button>
    <button class="sm" data-reset-pitch>${t.gig != null ? 'Optreden (' + (fmtSteps(t.gig) || '±0') + ')' : 'Zonder transpositie'}</button></div>
    <p class="small">${t.gig != null ? 'Je start in de toonsoort van het optreden.' : 'Alleen voor jou op dit apparaat.'} Het tempo en het blad blijven gelijk.</p>
    ${t.tuning ? `<section><b>Stemming van de opname</b>
      <p class="small">Voor de band: ${esc(fmtCents(band) || 'geen correctie')}${t.mine != null ? ` · <span data-mine>jij: ${esc(fmtCents(t.mine) || '0 ct')} (alleen jij)</span>` : ''}</p>
      <label>Halve tonen <select data-cent-semis${t.saving ? ' disabled' : ''}>${range(12, semis)}</select></label>
      <label>Fijn <strong data-cent-value>${signed(fine)} cent</strong></label>
      <div class="fine"><button class="sm" data-fine="-1" aria-label="1 cent lager"${t.saving ? ' disabled' : ''}>−</button>
        <input type="range" min="-50" max="50" step="1" value="${fine}" data-cents aria-label="Fijn, in cent"${t.saving ? ' disabled' : ''}>
        <button class="sm" data-fine="1" aria-label="1 cent hoger"${t.saving ? ' disabled' : ''}>+</button></div>
      <p class="small">100 cent is één halve toon. Klinkt de opname te laag? Zet hem hoger.</p>
      <div class="row">${writable ? `<button class="sm pri" data-save-cents${t.saving || unchanged ? ' disabled' : ''}>Opslaan voor de band</button>`
        : `<button class="sm pri" data-save-mine${unchanged ? ' disabled' : ''}>Alleen voor mij</button>`}
        ${t.mine != null ? '<button class="sm" data-clear-mine>Mijn correctie wissen</button>' : ''}</div>
      ${writable ? '' : '<p class="small">Alleen wie de opname deelde en de helpers slaan de stemming op voor de band. Jouw correctie blijft op dit apparaat.</p>'}</section>`
        : t.recording ? `<p class="small">${t.unavailable ? 'De gedeelde stemming kon niet worden opgehaald.' : 'Stemming ophalen…'}</p>` : ''}
    <div role="status">${esc(message)}</div>`;
  const steps = dialog.querySelector<HTMLSelectElement>('[data-steps]')!;
  steps.onchange = () => {
    t.original = false; t.touched = true; t.steps = +steps.value;
    if (t.gig == null && t.key) store(pref(t), t.steps);
    dialog?.querySelector('[data-original]')?.setAttribute('aria-pressed','false');
    void apply(t); update();
  };
  dialog.querySelector<HTMLButtonElement>('[data-close-pitch]')!.onclick = dismiss;
  dialog.querySelector<HTMLButtonElement>('[data-original]')!.onclick = () => {
    t.original = !t.original; void apply(t); draw(t);
  };
  dialog.querySelector<HTMLButtonElement>('[data-reset-pitch]')!.onclick = () => {
    t.original = false; t.touched = false; t.steps = t.gig ?? 0; t.preview = undefined;
    if (t.gig == null && t.key) store(pref(t), 0);
    void apply(t); draw(t);
  };
  const slider = dialog.querySelector<HTMLInputElement>('[data-cents]');
  const semisBox = dialog.querySelector<HTMLSelectElement>('[data-cent-semis]');
  if (slider && semisBox) {
    const save = dialog.querySelector<HTMLButtonElement>('[data-save-cents],[data-save-mine]')!;
    const audition = (fineValue: number) => {
      t.original = false; t.preview = joinCents(+semisBox.value, fineValue);
      slider.value = String(splitCents(t.preview).fine);
      dialog!.querySelector('[data-cent-value]')!.textContent = signed(+slider.value) + ' cent';
      dialog!.querySelector('[data-original]')!.setAttribute('aria-pressed','false');
      save.disabled = t.preview === (writable ? band : t.mine ?? band);
      void apply(t); update();
    };
    slider.oninput = () => audition(+slider.value);
    semisBox.onchange = () => audition(+slider.value);
    dialog.querySelectorAll<HTMLButtonElement>('[data-fine]').forEach(b => {
      b.onclick = () => audition(Math.max(-50, Math.min(50, +slider.value + +b.dataset.fine!)));
    });
    save.onclick = () => writable ? void saveBand(t) : saveMine(t);
    const clear = dialog.querySelector<HTMLButtonElement>('[data-clear-mine]');
    if (clear) clear.onclick = () => clearMine(t);
  }
  update();
}

export function initPitch() {
  document.head.append(Object.assign(document.createElement('style'), {textContent:`
    #pitchDialog{width:min(410px,calc(var(--safe-w) - 24px));max-height:calc(var(--safe-h) - 32px);overflow:auto;padding:16px}
    #pitchDialog :is(header,label){display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
    #pitchDialog :is(h2,p){margin:0}#pitchDialog h2{font-size:20px}
    #pitchDialog output{display:block;color:var(--accent-text);font-weight:600;margin:12px 0}
    #pitchDialog :is(section,.row,p,[role=status]){margin-top:10px}
    #pitchDialog section{border-top:1px solid var(--line);padding-top:12px}
    #pitchDialog input{width:100%;accent-color:var(--acc)}
    #pitchDialog .fine{display:flex;align-items:center;gap:8px;margin-top:6px}#pitchDialog .fine input{flex:1;min-width:0}
    #pitchDialog .fine button{min-width:44px;min-height:44px}#pitchDialog .row{display:flex;gap:8px;flex-wrap:wrap}
    #pitchDialog select{width:auto}#pitchDialog :is(button,select){min-height:40px}
    #pitchDialog [aria-pressed=true]{color:var(--bg);background:var(--ink)}`}));
  document.addEventListener('click', e => {
    if (!(e.target as HTMLElement).closest('[data-pitch]:not([hidden])') || !current || dialog) return;
    dialog = document.createElement('dialog');
    dialog.id = 'pitchDialog'; dialog.className = 'dlg'; dialog.setAttribute('aria-labelledby', 'pitchHeading');
    dialog.oncancel = e => { e.preventDefault(); dismiss() };
    document.body.append(dialog);
    draw(current); dialog.showModal();
  }, true);
  const recheck = () => { if (current) void refresh(current) };
  onLiveOpen(recheck);
  onLive(e => { if (current?.recording && e.path === url(current)) recheck() });
  on('me', () => { if (current && (current.member !== owner() || !full())) setPitchTarget(null) });
}
