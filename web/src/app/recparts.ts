import { t as uiText, uiAttribute } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// Sporen live with the recording player, not a particular view. The three
// controls share one status and one dialog. Nothing is shown without a worker
// (previously completed parts still play).
import { formDialog, api, app, bp, esc, full, modal, on, owner, settings, toast } from './core.ts';
import { partsStep } from './work.ts';
import { icon } from './icons.ts';
import { onLive, onLiveOpen } from './live.ts';
import * as P from './recplayer.ts';
import { PARTS, PRESETS, singleFile, withoutMe, meNote, type PartPreset } from '../music/parts.ts';
import { failGate } from './failgate.ts';

interface Status {
  state: 'deferred' | 'queued' | 'running' | 'ready' | 'failed';
  reason?: 'plan'|'server'|'quota'; progress: number; available: boolean; retry: boolean; request?: boolean; model?: string; bytes?: number; gen?: number;
}
const states = new Map<number, Status>();
let progressChanged: (id: number) => void = () => {};
export const partsProgress = (id: number) => allowed() ? partsStep(states.get(id)) : undefined;
const pending = new Map<number, symbol>();
// ROB-0: a failed status read (offline, 5xx, gone) waits a while before the next draw asks again.
const failed = failGate();
const path = (id: number) => `/api/recordings/${id}/parts`;
const allowed = () => !!app.me && full();
let dialog: HTMLDialogElement | null = null;
const slots = (id?: number) => document.querySelectorAll<HTMLElement>(id ? `[data-parts-id="${id}"]` : '[data-parts-id]');
export function partsNote(id: number) {
  const s = states.get(id);
  if (!allowed() || s?.state !== 'ready') return '';
  const demo = s.model?.startsWith('fake-') ? ' · testversie' : '';
  return `${uiText('uiOpnames.partijenKlaarGemaaktOpDe')}${demo}`;
}
function button(id: number, status?: Status) {
  const html = control(id, status);
  return html ? `<span data-parts-state="${status!.state}">${html}</span>` : '';
}
function control(id: number, status?: Status) {
  if (!allowed() || !status || P.editMode()) return '';
  const { state, available, retry, progress } = status;
  if (state === 'ready') {
    const k = P.playing()?.id === id ? P.partPreset() : 'all';
    return `<button type="button" class="sm" data-parts-open aria-haspopup="dialog" aria-pressed="${k !== 'all'}"
      data-tip="${musicText('music.ready')}">${icon('sliders')} ${k === 'all' ? musicText('music.stems') : PRESETS[k]}</button>`;
  }
  if (status.reason==='plan') return `<span class="small">${musicText('music.off')}</span>`;
  if (status.reason==='quota') return `<span class="small" data-parts-quota>${musicText('music.wait')}</span>`;
  if (!available) return '';
  if (state === 'deferred') return status.request
    ? `<button type="button" class="sm" data-parts-request aria-haspopup="dialog">${icon('sliders')} ${musicText('music.create')}</button>` : '';
  if (state === 'failed') return retry ? `${musicText('music.failed')} <button type="button" class="sm" data-parts-retry>${uiText('uiOpnames.opnieuw')}</button>` : '';
  return state === 'running' ? `${musicText('music.progress')} ${Math.floor(100 * progress)}%` : musicText('music.queued');
}
const rendered = new WeakMap<HTMLElement, string>();
function update() {
  for (const slot of slots()) {
    const id = Number(slot.dataset.partsId), s = states.get(id);
    const html = button(id, s);
    slot.hidden = !html;
    if (rendered.get(slot) !== html) {
      slot.innerHTML = html;
      rendered.set(slot, html);
      if (slot.id === 'tmParts' && s?.state === 'ready') slot.dispatchEvent(new Event('ready'));
    }
  }
  const note = document.querySelector<HTMLElement>('[data-parts-note]');
  if (note) note.textContent = partsNote(Number(note.dataset.partsNote));
  if (dialog?.open) {
    if (!allowed() || P.editMode() || P.playing()?.id !== Number(dialog.dataset.recording)) dialog.close();
    else draw(dialog);
  }
}
async function refresh(id: number) {
  if (!allowed()) return;
  const token = Symbol();
  pending.set(id, token);
  const r = await api<Status>('GET', path(id), undefined, true);
  if (token !== pending.get(id)) return;
  pending.delete(id);
  if (!allowed()) return;
  if (r.ok) failed.ok(String(id)); else failed.fail(String(id));
  if (r.ok) {
    const last = states.get(id);
    states.set(id, r.j);
    if (!last && r.j.state === 'ready') P.restoreParts(id);
    if (last?.state === 'ready' && (r.j.state !== 'ready' || r.j.gen !== last.gen)) reset(id);
  } else if (r.status === 403 || r.status === 404) {
    const known = states.delete(id);
    if (known || P.partPreset() !== 'all') reset(id, true);
  }
  update();
  progressChanged(id);
}
function reset(id: number, revoked = false) {
  if (P.playing()?.id !== id) return;
  dialog?.close();
  if (revoked) P.closePlayer();
  else P.selectPartPreset('all', false);
}
export function checkParts(id:number) {
  if (!states.has(id) && !pending.has(id) && failed.mayTry(String(id))) void refresh(id);
}
export const partsReady = (id: number) => states.get(id)?.state === 'ready';
export function partsSlot(id: number, where: 'rParts' | 'npParts' | 'pfParts' | 'tmParts') {
  if (!allowed() || id <= 0) return '';
  const s = states.get(id), html = button(id, s);
  if (!s && !pending.has(id) && failed.mayTry(String(id))) void refresh(id);
  return `<span id="${where}" data-parts-id="${id}" class="small"${html ? '' : ' hidden'}>${html}</span>`;
}

function open(id: number, anchor: string) {
  const r = P.playing(), s = states.get(id);
  if (!allowed() || !r || r.id !== id || s?.state !== 'ready' || dialog?.open) return;
  const me = withoutMe(app.me?.roles ?? [], app.me?.instrument || settings.instrument);
  const { dialog: box, show: showPanel } = formDialog('panel');
  dialog = box;
  box.id = 'parts';
  box.dataset.recording = String(id);
  box.setAttribute('aria-labelledby', 'partsTitle');
  const order: PartPreset[] = ['all', 'mix', 'no-vocals', 'vocals', 'no-drums', 'no-bass', 'no-rest'];
  const presets = order.map(k => {
    const href = singleFile(k) ? P.partUrl(id, k) + '&download=1' : bp(`/api/recordings/${id}/audio`);
    return `<div class="rp-choice">
      <button type="button" data-preset="${k}">${k === 'mix' ? icon('sliders') : ''}${PRESETS[k]}${me === k ? ` ${uiText('firstcard.me')}` : ''}</button>
      ${k !== 'mix' ? `<a download data-part-download="${k}" aria-label="${PRESETS[k]} downloaden" title="${PRESETS[k]} downloaden" href="${esc(href)}">${icon('download')}</a>` : ''}
    </div>`;
  }).join('');
  const rows = Object.entries(PARTS).map(([k, label], i) => `<div data-part="${k}" data-index="${i}">
    <b>${label}</b>
    <button type="button" data-pmute aria-label="${label} ${uiAttribute('uiOpnames.dempen')}" title="${uiAttribute('context.mute')}">M</button>
    <button type="button" data-psolo aria-label="${label} solo" title="${uiAttribute('uiOpnames.solo')}">S</button>
    <input type="range" min="0" max="100" step="1" data-pgain aria-label="${uiAttribute('uiOpnames.volume')} ${label}">
    <output></output>
  </div>`).join('');
  box.innerHTML = `<header>
    <div><h2 id="partsTitle">${musicText('music.stems')}</h2><div class="small">${esc(r.name || uiText('firstcard.recording'))}</div></div>
    <button type="button" class="pri" data-pplay></button>
    <button type="button" data-pclose autofocus aria-label="${musicText('music.hide')}">${icon('x')}</button>
  </header>
  <div class="rp-body">
    <div class="rp-choices" role="group" aria-label="${uiAttribute('uiOpnames.kiesEenVersie')}">${presets}</div>
    ${meNote(me) ? `<p class="small" data-me-note="${meNote(me)}">${uiText(meNote(me) === 'shared' ? 'uiOpnames.zonderMijRest' : 'uiOpnames.zonderMijZang')}</p>` : ''}
    <section class="rp-mixer" aria-label="${uiAttribute('uiOpnames.mixer')}" hidden>
      ${rows}
      <p class="small">${uiText('uiOpnames.mDemptEenPartijMet')}</p>
      <p class="small">${uiText('uiOpnames.deMixerKanStoppenAls')}</p>
    </section>
    <p class="small">${icon('download')} ${uiText('uiOpnames.downloadEenVersieOmDe')}</p>
    <div class="rp-note small"><b>${uiText('uiOpnames.gemaaktOpDeServerVan')}${s.bytes ? ` · ${(s.bytes / 1048576).toLocaleString('nl-NL', { maximumFractionDigits: 1 })} MB` : ''}</b><br>
      ${s.model?.startsWith('fake-') ? uiText('uiOpnames.testversieMetFrequentiefiltersOmDe') : uiText('uiOpnames.deComputerHaaltDePartijen')}</div>
  </div>`;
  box.addEventListener('close', () => {
    box.remove();
    if (dialog === box) dialog = null;
    document.querySelector<HTMLElement>(`#${anchor} [data-parts-open]`)?.focus({ preventScroll: true });
  });
  box.addEventListener('click', e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('button');
    if (!b) return;
    if (b.hasAttribute('data-pclose')) { box.close(); return }
    if (b.hasAttribute('data-pplay')) { P.toggle(); return }
    if (b.dataset.preset) {
      P.selectPartPreset(b.dataset.preset as PartPreset);
      if (P.partMixer()) box.querySelector('.rp-mixer')?.scrollIntoView({ block: 'nearest' });
      return;
    }
    const row = b.closest<HTMLElement>('[data-part]'), mix = P.partMixer();
    if (!row || !mix) return;
    const i = Number(row.dataset.index), st = mix.stems[i];
    mix.set(i, b.hasAttribute('data-pmute') ? { mute: !st.mute } : { solo: !st.solo });
    draw(box);
  });
  box.addEventListener('input', e => {
    const input = e.target as HTMLInputElement, row = input.closest<HTMLElement>('[data-part]');
    if (!row) return;
    P.partMixer()?.set(Number(row.dataset.index), { vol: input.valueAsNumber / 100 });
    draw(box);
  });
  document.body.append(box);
  draw(box);
  showPanel({head:box.querySelector('header')!});
}
function draw(box: HTMLDialogElement) {
  const play = box.querySelector('button[data-pplay]')!;
  play.innerHTML = icon(P.isPlaying() ? 'pause' : 'play');
  play.setAttribute('aria-label', P.isPlaying() ? uiText('learn.pause') : uiText('context.play'));
  const mix = P.partMixer();
  for (const b of box.querySelectorAll<HTMLElement>('[data-preset]')) b.setAttribute('aria-pressed', String(P.partPreset() === b.dataset.preset));
  box.querySelector<HTMLElement>('.rp-mixer')!.hidden = !mix;
  if (!mix) return;
  const gains = mix.gains();
  for (const row of box.querySelectorAll<HTMLElement>('[data-part]')) {
    const i = Number(row.dataset.index), st = mix.stems[i];
    row.querySelector('[data-pmute]')!.setAttribute('aria-pressed', String(st.mute));
    row.querySelector('[data-psolo]')!.setAttribute('aria-pressed', String(st.solo));
    row.querySelector('input')!.value = String(Math.round(st.vol * 100));
    row.querySelector('output')!.value = Math.round(st.vol * 100) + '%';
    row.classList.toggle('rp-silent', gains[i] === 0);
  }
}

export function initParts(ensure: (id: number) => boolean, changed: (id: number) => void) {
  progressChanged = changed;
  document.head.append(Object.assign(document.createElement('style'), { textContent: CSS }));
  document.addEventListener('click', async e => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-parts-open],[data-parts-retry],[data-parts-request]');
    const slot = b?.closest<HTMLElement>('[data-parts-id],[data-parts-for]');
    if (!allowed() || !slot || !b) return;
    const id = Number(slot.dataset.partsId ?? slot.dataset.partsFor);
    const request = b.hasAttribute('data-parts-request');
    if (request || b.hasAttribute('data-parts-retry')) {
      const who = owner();
      if (request) {
        if (!await modal({ title: musicText('music.make'), icon: 'sliders', ok: musicText('music.create'),
          note: uiText('uiOpnames.akkoordVerwerktDeHeleOpname') })) return;
        if (who !== owner() || !allowed() || !states.get(id)?.request || !slots(id).length) return;
      }
      b.disabled = true;
      const r = await api('POST', path(id));
      b.disabled = false;
      if (who !== owner()) return;
      if (!r.ok) toast(r.status === 507 ? `${musicText('music.wait')} ${uiText('uiOpnames.meerNodigBandInstellingenPlan')}` : request ? uiText('uiOpnames.partijenAanvragenLukteNiet') : uiText('uiOpnames.opnieuwProberenLukteNiet'), r.status === 507 ? 7000 : undefined);
      void refresh(id);
    } else if (P.playing()?.id === id || (slot.id === 'rParts' && ensure(id))) open(id, slot.id);
  });
  let identity = owner();
  on('me', () => {
    if (owner() === identity && allowed()) return;
    identity = owner();
    pending.clear(); states.clear();
    if (P.partPreset() !== 'all') P.closePlayer();
    update();
  });
  P.onPlayer(e => { if (e === 'state') update() });
  function recheck() {
    // A policy change can affect hidden recordings too. Let them fetch
    // fresh controls when opened, without fetching the entire library.
    const ids = new Set(Array.from(slots(), el => Number(el.dataset.partsId)));
    if (P.playing()) ids.add(P.playing()!.id);
    for (const [id, s] of states) if (s.state !== 'ready' && !ids.has(id)) states.delete(id);
    pending.clear();
    for (const id of ids) if (id > 0) void refresh(id);
  }
  onLiveOpen(recheck);
  window.addEventListener('online', recheck);
  onLive(e => {
    if (e.topic !== 'recordings' || !allowed()) return;
    if (e.type === 'job' && e.data?.kind === 'parts') {
      const { recording: id, state, progress } = e.data;
      if (!slots(id).length && P.playing()?.id !== id) { states.delete(id); pending.delete(id); return }
      if (state === 'running' || state === 'queued') {
        pending.delete(id);
        // A replacement may be processed while the previous set is still usable.
        if (states.get(id)?.state === 'ready') return;
        states.set(id, { available: true, retry: false, state, progress });
        update(); progressChanged(id);
      } else void refresh(id);
    }
    if (e.type === 'changed') {
      if (e.path === '/api/recordings/parts-policy') return recheck();
      const m = /^\/api\/recordings\/(\d+)(?:\/(?:share|helpers|parts|complete))?$/.exec(e.path ?? '');
      if (m) {
        const id = Number(m[1]);
        if (slots(id).length || P.playing()?.id === id) void refresh(id);
        else { states.delete(id); pending.delete(id) }
      }
    }
  });
}
const CSS = `
[data-parts-id]{max-width:100%;overflow-wrap:anywhere}
[data-parts-id] button{white-space:normal;max-width:100%}
#pfParts:not([hidden]){display:block;margin-bottom:12px}
#parts{box-sizing:border-box;width:min(560px,calc(var(--safe-w) - 24px));max-width:none;max-height:calc(100dvh - var(--safe-y) - var(--safe-end) - 24px);
 margin:auto;padding:0;overflow:hidden;border:1px solid var(--line);border-radius:18px;background:var(--bg);color:var(--ink);box-shadow:0 20px 70px #0004;--rp-pad:clamp(12px,4vw,20px)}
#parts[open]{display:flex;flex-direction:column}#parts::backdrop{background:#11182780}
#parts header{display:flex;align-items:center;gap:8px;flex-shrink:0;padding:12px var(--rp-pad);border-bottom:1px solid var(--line)}
#parts h2{margin:0 0 2px;font-size:21px;line-height:1.15}
#parts header div{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#parts header>div{flex:1}
#parts button,#parts a{box-sizing:border-box;display:inline-flex;align-items:center;justify-content:center;gap:6px;min-height:42px;padding:5px 9px;font-size:14px;line-height:1.2}
#parts header button,#parts a{min-width:42px}#parts a{color:var(--ink);border:1px solid var(--line);border-radius:8px}
#parts a:hover{color:var(--accent-text);background:var(--card)}
#parts button[aria-pressed=true],[data-parts-open][aria-pressed=true]{color:var(--bg);background:var(--ink);border-color:var(--ink)}
#parts .rp-body{padding:var(--rp-pad);overflow:auto;overscroll-behavior:contain}
.rp-choices{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px 14px}
.rp-choice{display:flex;gap:3px}.rp-choice button{flex:1;min-width:0;white-space:normal;overflow-wrap:anywhere}
#parts .rp-choice button{justify-content:flex-start;text-align:left}
.rp-choice:has([data-preset=no-rest]){grid-column:1/-1}
.rp-choice:has([data-preset=mix]){grid-row:1;grid-column:2}
.rp-note,.rp-mixer{margin-top:14px;border-top:1px solid var(--line);padding-top:12px}
#parts p{margin:10px 0 0}
#parts [data-part]{display:grid;grid-template-columns:4em 40px 40px minmax(0,1fr) 3em;gap:6px;align-items:center;font-size:14px;padding-block:2px}
#parts [data-part] input{min-width:0;width:100%;padding:0;margin:0;height:40px;accent-color:var(--acc)}
#parts output{font-variant-numeric:tabular-nums;text-align:right;font-size:13px}
#parts .rp-silent :is(b,output){color:var(--mut)}
@media(max-width:470px){
 .rp-choices{gap:6px}.rp-choice:has([data-preset^=no-]),.rp-choice:has([data-preset=vocals]){grid-column:1/-1}
 #parts [data-part]{grid-template-columns:3.5em 37px 37px minmax(0,1fr) 2.8em;gap:4px}
}
`;
