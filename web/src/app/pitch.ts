// Tuning is a revision on the audio. A personal key and bypass are local.
// The rest of the player owns time, speed, looping, stems and source access.
import { api, esc, full, load, on, owner, store } from './core.ts';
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
  tuning?: Tuning;
  preview?: number;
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
const cents = (t: Session) => t.original ? 0 : t.steps * 100 + (t.preview ?? t.tuning?.cents ?? 0);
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
  const t = current = { ...target, member, steps: target.gig ?? 0, original: false,
    unavailable: false, failed: false, loading: false } as Session;
  if (same) {
    t.steps = prev.steps; t.original = prev.original; t.tuning = prev.tuning;
  } else if (target.gig == null && target.key) {
    const saved = load(pref(t), 0);
    if (Number.isInteger(saved) && Math.abs(saved) <= 12) t.steps = saved;
  }
  t.audio.addEventListener('seeking', reset);
  void apply(t);
  if (!same || !t.tuning) void refresh(t);
}

function caption(t: Session) {
  if (t.failed) return 'Origineel · geen toonregeling';
  if (t.loading) return 'Toon laden…';
  if (t.original) return 'Origineel';
  const correction = t.preview ?? t.tuning?.cents ?? 0;
  return [fmtSteps(t.steps), correction ? signed(correction) + ' ct' : ''].filter(Boolean).join(' · ') || 'Toonhoogte';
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
async function save(t: Session) {
  if (!dialog || current !== t || !t.tuning?.writable || t.preview == null || t.saving) return;
  const n = ++request;
  t.saving = true;
  dialog.querySelectorAll<HTMLButtonElement | HTMLInputElement>('[data-save-cents],[data-cents]').forEach(el => { el.disabled = true });
  const r = await api<Tuning>('PUT', url(t), { audio_rev:t.tuning.audio_rev, rev:t.tuning.rev, cents:t.preview }, true);
  t.saving = false;
  if (current !== t || request !== n) return;
  if (r.ok || r.status === 409) {
    if (r.ok) t.preview = undefined;
    t.tuning = r.j;
    void apply(t);
    draw(t, r.ok ? 'Stemming opgeslagen voor deze opname.' : 'De stemming is intussen gewijzigd naar ' + signed(r.j.cents) + ' cent. Controleer je voorstel voordat je opnieuw opslaat.');
  } else {
    draw(t, 'Opslaan lukte niet. Je voorstel is nog niet gedeeld.');
  }
}
function draw(t: Session, message = '') {
  if (!dialog) return;
  const fine = t.preview ?? t.tuning?.cents ?? 0;
  const options = Array.from({length:25}, (_,i) => `<option value="${i-12}"${i-12 === t.steps ? ' selected' : ''}>${fmtSteps(i-12) || '±0'}</option>`).join('');
  dialog.innerHTML = `<header><h2 id="pitchHeading">Toonhoogte</h2><button class="sm" data-close-pitch>Sluiten</button></header>
    <output aria-live="polite"></output>
    <label>Voor mij · tonen <select data-steps>${options}</select></label>
    <div class="row"><button class="sm" data-original aria-pressed="${t.original}">Origineel</button>
    <button class="sm" data-reset-pitch>${t.gig != null ? 'Optreden (' + (fmtSteps(t.gig) || '±0') + ')' : 'Zonder transpositie'}</button></div>
    <p class="small">${t.gig != null ? 'Je start in de toonsoort van het optreden.' : 'Alleen voor jou op dit apparaat.'} Het tempo en het blad blijven gelijk.</p>
    ${t.tuning ? `<section><b>Stemming van de opname</b>
      <p class="small">Voor iedereen met toegang · ${signed(t.tuning.cents)} cent</p>
      ${t.tuning.writable ? `<label>Voorbeluisteren <strong data-cent-value>${signed(fine)} cent</strong>
        <input type="range" min="-100" max="100" step="1" value="${fine}" data-cents${t.saving ? ' disabled' : ''}></label>
        <p class="small">100 cent is één halve toon. Klinkt de opname te laag? Schuif naar rechts.</p>
        <button class="sm pri" data-save-cents${t.saving || fine === t.tuning.cents ? ' disabled' : ''}>Opslaan voor de opname</button>` : ''}</section>`
        : t.recording ? `<p class="small">${t.unavailable ? 'De gedeelde stemming kon niet worden opgehaald.' : 'Stemming ophalen…'}</p>` : ''}
    <div role="status">${esc(message)}</div>`;
  const steps = dialog.querySelector<HTMLSelectElement>('[data-steps]')!;
  steps.onchange = () => {
    t.original = false; t.steps = +steps.value;
    if (t.gig == null && t.key) store(pref(t), t.steps);
    dialog?.querySelector('[data-original]')?.setAttribute('aria-pressed','false');
    void apply(t);
  };
  dialog.querySelector<HTMLButtonElement>('[data-close-pitch]')!.onclick = dismiss;
  dialog.querySelector<HTMLButtonElement>('[data-original]')!.onclick = () => {
    t.original = !t.original; void apply(t); draw(t);
  };
  dialog.querySelector<HTMLButtonElement>('[data-reset-pitch]')!.onclick = () => {
    t.original = false; t.steps = t.gig ?? 0; t.preview = undefined;
    if (t.gig == null && t.key) store(pref(t), 0);
    void apply(t); draw(t);
  };
  const slider = dialog.querySelector<HTMLInputElement>('[data-cents]');
  if (slider) {
    const button = dialog.querySelector<HTMLButtonElement>('[data-save-cents]')!;
    slider.oninput = () => {
      t.original = false; t.preview = +slider.value;
      dialog!.querySelector('[data-cent-value]')!.textContent = signed(t.preview) + ' cent';
      dialog!.querySelector('[data-original]')!.setAttribute('aria-pressed','false');
      button.disabled = t.preview === t.tuning?.cents;
      void apply(t);
    };
    button.onclick = () => void save(t);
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
