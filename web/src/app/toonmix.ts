import { locale, t as uiText, uiAttribute } from './i18n.ts';
import { t as musicText } from './i18n.ts';
// One sheet on the shared player. Player capabilities come from the
// active source, never the currently visible song or recording page.
import { app, esc, settings } from './core.ts';
import { splitCents, joinCents, fmtCents, type PlayResolved } from '../music/playsettings.ts';
import { fmtSteps } from '../song/chord.ts';
import { PRESETS, withoutMe, meNote, type PartPreset } from '../music/parts.ts';
import { audioClickSlot, hasAudioClick } from './audioClick.ts';
import { partsSlot, partsReady } from './recparts.ts';
import type { Session } from './playstate.ts';
import type { StemMix } from './player.ts';

export interface MixControls {
  speed: number;
  rates: number[];
  rate(v: number): void;
  preset?: PartPreset;
  ready?: boolean;
  choose?(p: PartPreset): void;
  mix?: StemMix;
  redrawMix?(): void;
  count?: boolean;
  toggleCount?(): void;
}
interface Actions {
  dismiss(): void;
  saveBand(t: Session): Promise<void>;
  saveMine(t: Session): void;
  clearMine(t: Session): void;
  apply(t: Session): Promise<void>;
  draw(t: Session, message?: string): void;
  update(): void;
}
const signed = (n: number) => (n > 0 ? '+' : '') + n;
const heardCorrection = (t: Session) => t.preview ?? t.mine ?? t.tuning?.cents ?? 0;
function presets(c: MixControls) {
  const me = withoutMe(app.me?.roles ?? [], app.me?.instrument || settings.instrument);
  const keys = Object.keys(PRESETS) as PartPreset[];
  const order = me ? [me, ...keys.filter(k => k !== me)] : keys;
  const note = meNote(me);
  return `<div class="row">${order.map(k => `<button type="button" class="sm" data-tm-part="${k}" aria-pressed="${c.preset === k}">${k === me ? `${uiText('uiOpnames.zonderMij')} ` : ''}${PRESETS[k]}</button>`).join('')}</div>`
    + (note ? `<p class="small" data-me-note="${note}">${uiText(note === 'shared' ? 'uiOpnames.zonderMijRest' : 'uiOpnames.zonderMijZang')}</p>` : '');
}

function mixer(mix: StemMix) {
  return mix.stems.map((st,i) => `<div class="tmStem"><b>${esc(st.label)}</b>
    <button class="sm" data-mute="${i}" aria-label="${esc(st.label)} ${uiAttribute('uiOpnames.dempen')}" aria-pressed="${st.mute}">M</button>
    <button class="sm" data-solo="${i}" aria-label="${esc(st.label)} solo" aria-pressed="${st.solo}">S</button>
    <input type="range" min="0" max="1" step="0.05" value="${st.vol}" data-gain="${i}" aria-label="${uiAttribute('uiOpnames.volume')} ${esc(st.label)}"></div>`).join('');
}

export function drawMixSheet(dialog: HTMLDialogElement, t: Session, sound: PlayResolved, actions: Actions, message = '') {
  const { dismiss, draw, apply, update, saveBand, saveMine, clearMine } = actions;
  const c = t.controls(), stage = t.stage != null, moment = t.transpose != null;
  const previous = dialog.scrollTop;
  const key = stage ? t.stage! : t.override ?? (moment ? 0 : t.semis ?? 0);
  const origin = moment ? `${uiText('firstsub.gig')} ` + (fmtSteps(t.transpose!) || '±0') : t.song ? uiText('uiOpnames.jouwToonsoort') : 'Tijdelijk';
  const limit = t.setKey ? 11 : 12;
  const ready = c.choose && (c.ready ?? partsReady(t.recording));
  const pulse = audioClickSlot();
  const canPulse = hasAudioClick();
  const { semis, fine } = splitCents(heardCorrection(t));
  const range = (n: number, sel: number) => Array.from({length:2*n+1}, (_,i) => `<option value="${i-n}"${i-n === sel ? ' selected' : ''}>${fmtSteps(i-n) || '±0'}</option>`).join('');
  const band = t.tuning?.cents ?? 0, writable = !!t.tuning?.writable;
  // Saving for the band compares with the band's value; my own with what I hear now.
  const unchanged = t.preview == null || t.preview === (writable ? band : t.mine ?? band);
  dialog.innerHTML = `<header><h2 id="pitchHeading">${uiText('uiOpnames.toonEnMix')}</h2><button class="sm" data-close-pitch>${uiText('firstcard.close')}</button></header>
    <p class="small">${esc(t.title)}</p>
    <section><h3>${uiText('chart.key')}</h3>
      <p class="small">${origin}${stage ? ' · Podium ' + (fmtSteps(key) || '±0') + ` ${uiText('uiOpnames.alleenDitScherm')}` : ''}</p>
      ${t.audio || t.setKey ? `<div class="row"><button data-key-step="-1" aria-label="${uiAttribute('uiLiedjes.halveToonLager')}"${key <= -limit ? ' disabled' : ''}>−½</button>
        <b data-key>${esc(sound.sheet.key || uiText('songs.sheetLabel'))} ${fmtSteps(sound.sheet.steps) || '±0'}</b>
        <button data-key-step="1" aria-label="${uiAttribute('uiLiedjes.halveToonHoger')}"${key >= limit ? ' disabled' : ''}>+½</button>
        <button class="sm" data-reset-pitch>${moment ? uiText('uiOpnames.terugNaarOptreden') : stage || t.setKey ? uiText('uiOpnames.terugNaarBlad') : uiText('uiOpnames.mijnWeergave')}</button></div>
      ${!t.setKey ? `<label class="small">${uiText('uiOpnames.tijdelijkVoorMijTonen')} <select data-steps>${range(12, key)}</select></label>` : ''}` : ''}
      ${sound.notes.length ? `<p class="small tmNote">${sound.notes.map(esc).join(' ')}</p>` : ''}
      ${t.alt ? `<p class="small tmAlt"><span>${esc(uiText(t.alt.id === 'file' ? 'tm.altNone' : 'tm.altHint'))}</span> <button type="button" class="sm" data-tm-alt="${esc(t.alt.id)}">${esc(t.alt.id === 'file' ? uiText('tm.altFile') : uiText('tm.altPlay', { name: t.alt.label }))}</button></p>` : ''}
      ${t.match && (sound.follow != null || t.matching) ? `<button class="sm" data-match>${t.matching ? uiText('uiOpnames.mijnBladTerug') : `${uiText('uiOpnames.bladIn')} ` + esc(t.base || uiText('toonmix.originalPitch')) + ` ${uiText('uiOpnames.zolangDitSpeelt')}`}</button>` : ''}
    </section>
    ${t.audio ? `<section><h3>${uiText('uiOpnames.opnameKlinkt')}</h3>
    <output data-heard aria-live="polite"></output>
    <button class="sm" data-original aria-pressed="${t.original}">${uiText('uiOpnames.origineel')}</button>
    ${t.tuning ? `
      <p class="small">${uiText('uiOpnames.voorDeBand2')} ${esc(fmtCents(band) || uiText('uiOpnames.geenCorrectie'))}${t.tuning.updated ? ' · '+esc(t.tuning.author || uiText('uiLiedjes.bandlid'))+' · '+new Date(t.tuning.updated).toLocaleDateString(locale()) : ''}${t.mine != null ? ` · <span data-mine>${uiText('copy.you')}: ${esc(fmtCents(t.mine) || '0 ct')} ${uiText('uiOpnames.alleenJij2')}</span>` : ''}</p>
      <label>${uiText('uiOpnames.halveTonen')} <select data-cent-semis${t.saving ? ' disabled' : ''}>${range(12, semis)}</select></label>
      <label>${uiText('uiOpnames.fijn')} <strong data-cent-value>${signed(fine)} cent</strong></label>
      <div class="fine"><button class="sm" data-fine="-1" aria-label="1 cent lager"${t.saving ? ' disabled' : ''}>−</button>
        <input type="range" min="-50" max="50" step="1" value="${fine}" data-cents aria-label="${uiAttribute('uiOpnames.fijnInCent')}"${t.saving ? ' disabled' : ''}>
        <button class="sm" data-fine="1" aria-label="1 cent hoger"${t.saving ? ' disabled' : ''}>+</button></div>
      <p class="small">${uiText('uiOpnames.n100CentIsEenHalve')}</p>
      <div class="row">${writable ? `<button class="sm pri" data-save-cents${t.saving || unchanged ? ' disabled' : ''}>${uiText('uiOpnames.opslaanVoorDeBand')}</button>`
        : `<button class="sm pri" data-save-mine${unchanged ? ' disabled' : ''}>${uiText('uiOpnames.alleenVoorMij')}</button>`}
        ${t.mine != null ? `<button class="sm" data-clear-mine>${uiText('uiOpnames.mijnCorrectieWissen')}</button>` : ''}</div>
      ${writable ? '' : `<p class="small">${uiText('uiOpnames.alleenWieDeOpnameDeelde')}</p>`}`
        : t.recording ? `<p class="small">${t.unavailable ? uiText('uiOpnames.deGedeeldeStemmingKonNiet') : uiText('uiOpnames.stemmingOphalen')}</p>` : ''}
      <div role="status">${esc(message)}</div></section>` : ''}
    ${t.audio ? `<section class="tmParts"><h3>${musicText('music.stems')}</h3>
      ${ready ? presets(c) : t.recording && (c.choose || !partsReady(t.recording)) ? partsSlot(t.recording,'tmParts') : ''}
      ${c.mix ? mixer(c.mix) : ''}
      ${ready || c.mix ? `<p class="small">${uiText('uiOpnames.jeMixBlijftOpDit')} ${t.song ? uiText('uiLiedjes.ditLiedje') : uiText('uiOpnames.dezeOpname')}.</p>` : ''}
    </section>` : `<section class="tmOff" aria-disabled="true"><h3>${uiText('uiOpnames.opnameKlinktNietInstelbaar')}</h3><h3>${musicText('music.stems')} ${uiText('uiOpnames.nietBeschikbaar2')}</h3></section>`}
    ${c.rates.length ? `<section><h3>${uiText('uiOpnames.tempo')}</h3><div class="row">${c.rates.map(v => `<button class="sm" data-tm-rate="${v}" aria-pressed="${c.speed === v}">${v === 1 ? uiText('set.normal') : Math.round(v*100)+'%'}</button>`).join('')}</div>
    ${c.rates.length === 1 ? `<p class="small">${uiText('uiOpnames.dezeVideoBiedtGeenAndere')}</p>` :
      stage || moment ? `<p class="small">${uiText('uiOpnames.jeBegintOp100Aanpassingen')}</p>` :
      t.song || t.recording ? `<p class="small">${uiText('uiOpnames.jeOefentempoBlijftOpDit')}</p>` : ''}</section>` : `<section class="tmOff" aria-disabled="true"><h3>${uiText('uiOpnames.tempoNietInstelbaar')}</h3></section>`}
    ${canPulse || c.toggleCount ? `<section><h3>${uiText('landing.laneClick')}</h3><div class="row">
      ${c.toggleCount ? `<button class="sm" data-tm-count data-enabled-label=" · ${uiText('copy.on')}" aria-pressed="${c.count}">${uiText('uiOpnames.aftellen')}</button>` : ''}
      ${pulse}</div></section>` : ''}`;
  dialog.scrollTop = previous;
  const change = (n: number, reset = false) => {
    t.original = false;
    if (t.setKey) {
      t.setKey(n);
      if (stage) t.stage = n; else t.semis = n;
    } else t.override = reset ? undefined : n;
    void apply(t); draw(t);
  };
  dialog.querySelectorAll<HTMLButtonElement>('[data-key-step]').forEach(b => b.onclick = () => change(key + Number(b.dataset.keyStep)));
  // The note leads somewhere (E42): one tap to the song's own recording.
  const alt = dialog.querySelector<HTMLButtonElement>('[data-tm-alt]');
  if (alt) alt.onclick = () => { const go = t.alt; dismiss(); go?.run() };
  const match = dialog.querySelector<HTMLButtonElement>('[data-match]');
  if (match) match.onclick = () => t.match?.();
  const count = dialog.querySelector<HTMLButtonElement>('[data-tm-count]');
  if (count) count.onclick = () => { c.toggleCount?.(); draw(t) };
  dialog.querySelectorAll<HTMLButtonElement>('[data-tm-rate]').forEach(b => b.onclick = () => { c.rate(Number(b.dataset.tmRate)); draw(t) });
  dialog.querySelectorAll<HTMLButtonElement>('[data-tm-part]').forEach(b => b.onclick = () => { c.choose?.(b.dataset.tmPart as PartPreset); draw(t) });
  if (c.mix) {
    const mix = c.mix;
    dialog.querySelectorAll<HTMLButtonElement>('[data-mute],[data-solo]').forEach(b => b.onclick = () => {
      const field = b.dataset.mute != null ? 'mute' : 'solo';
      const i = Number(b.dataset[field]);
      mix.set(i, { [field]: !mix.stems[i][field] }); c.redrawMix?.(); draw(t);
    });
    dialog.querySelectorAll<HTMLInputElement>('[data-gain]').forEach(b => b.oninput = () => {
      mix.set(Number(b.dataset.gain), {vol:+b.value}); c.redrawMix?.();
    });
  }
  dialog.querySelector('#tmParts')?.addEventListener('ready', () => { draw(t) }, { once:true });
  const steps = dialog.querySelector<HTMLSelectElement>('[data-steps]');
  if (steps) steps.onchange = () => change(+steps.value);
  dialog.querySelector<HTMLButtonElement>('[data-close-pitch]')!.onclick = dismiss;
  const original = dialog.querySelector<HTMLButtonElement>('[data-original]');
  if (original) original.onclick = () => { t.original = !t.original; void apply(t); draw(t) };
  const reset = dialog.querySelector<HTMLButtonElement>('[data-reset-pitch]');
  if (reset) reset.onclick = () => {
    t.preview = undefined;
    change(0, true);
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

export function mixStyle() {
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
    #pitchDialog h3{margin:0;font:700 15px Inter,sans-serif}
    #pitchDialog :is(button,select){min-height:44px;min-width:44px}
    #pitchDialog .tmStem{display:grid;grid-template-columns:1fr 44px 44px 30%;gap:6px;align-items:center;margin-top:8px;overflow-wrap:anywhere}
    #pitchDialog .tmStem input{min-width:0}
    #pitchDialog .tmNote{border-left:3px solid var(--acc);padding:8px}
    #pitchDialog .tmAlt{display:flex;flex-wrap:wrap;align-items:center;gap:6px 8px}
    #pitchDialog header{position:sticky;top:-16px;background:var(--bg);z-index:2;padding:8px 0}
    #pitchDialog .tmParts:not(:has(.tmStem,[data-tm-part],#tmParts:not([hidden]))){display:none}
    #pitchDialog .tmOff{color:var(--mut)}#pitchDialog .tmOff h3+h3{margin-top:8px}
    #pitchDialog #tmParts,#pitchDialog [data-match]{margin-top:8px}
    #pitchDialog [data-tm-count][aria-pressed=true]::after{content:attr(data-enabled-label)}
    #pitchDialog [data-heard]{font-size:14px}
    #pitchDialog [data-key]{text-align:center;min-width:62px}
    #pitchDialog [data-key-step]{padding-inline:6px}
    #pitchDialog :is(.small,h2){overflow-wrap:anywhere}
    #pitchDialog :is(.row,.fine,label){min-width:0}
    #pitchDialog [data-tm-part]{white-space:normal}
    @media(max-width:700px){#pitchDialog{width:var(--safe-w);max-width:100%;margin:auto auto 0;border-radius:20px 20px 0 0;padding-bottom:calc(16px + var(--safe-b,0px))}}
    #pitchDialog [aria-pressed=true]{color:var(--bg);background:var(--ink)}`}));
}
