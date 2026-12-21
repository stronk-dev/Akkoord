import { t as uiText, uiAttribute } from './i18n.ts';
// Meetikken (AANVULLEN.md §4.6.3, A7): the member taps the first beat of
// every bar while the song plays, by a big button or the space bar. It works
// with whatever Meespelen plays (a take, a track, the YouTube or Spotify
// player, or the manual clock when a player gives no position), because it
// only reads that clock. The taps become the `taps` input of writeBars
// (song/takeinputs.ts tapInputs). The meter is asked once unless Time: says it.
//
// A small screen of its own, with no knowledge of the dock: the caller passes
// the clock. follow.ts opens it from Meespelen; Aanvullen (P38) can open it
// through follow.ts meetikken().

import { t as labelText } from './i18n.ts';
import { esc } from './core.ts';
import { icon } from './icons.ts';
import { fmtClock } from '../song/parse.ts';
import type { Meter } from '../music/beat.ts';
import { TAP_METERS, addTap, tapSummary } from '../song/takeinputs.ts';

/** The clock Meetikken reads: Meespelen's (or any player with a position). */
export interface TapClock {
  time(): number;
  playing(): boolean;
  toggle(): void;
  /** What plays, for the header ("Referentie-take", "Spotify"). */
  source: string;
  title: string;
  /** The meter from Time:; without it the screen asks. */
  meter?: Meter;
}

export interface TapResult { taps: number[]; meter: Meter }

const css = `
dialog.dlg.meetikken{width:min(460px,calc(var(--safe-w) - 24px));padding:0;overflow-wrap:anywhere}
.meetikken header,.meetikken footer{display:flex;align-items:center;gap:8px;padding:10px 16px;background:var(--bg)}
.meetikken header{border-bottom:1px solid var(--line)}
.meetikken header div{flex:1;min-width:0;display:grid}
.meetikken footer{border-top:1px solid var(--line);justify-content:flex-end}
.meetikken main{display:grid;gap:12px;padding:14px 16px}
.meetikken button{min-height:44px}
.meetikken .mt-row{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.meetikken .mt-meter label{display:inline-flex;align-items:center;gap:4px;padding:6px 10px;border:1px solid var(--line);border-radius:999px;cursor:pointer}
.meetikken .mt-meter input{margin:0}
.meetikken .mt-meter label:has(input:checked){border-color:var(--acc);background:color-mix(in srgb,var(--acc) 12%,transparent)}
.meetikken output{font-variant-numeric:tabular-nums;min-width:4.5em}
.meetikken .mt-one{width:100%;min-height:150px;font:800 64px/1 var(--display,inherit);border-radius:18px;touch-action:manipulation;user-select:none;-webkit-user-select:none}
.meetikken .mt-one.hit{transform:scale(.97);filter:brightness(1.15)}
.meetikken .mt-one:disabled{opacity:.45}
.meetikken [role=status]{min-height:1.4em;font-weight:600}
@media(max-width:600px){dialog.dlg.meetikken{inset:var(--safe-y) var(--safe-r) var(--safe-end) var(--safe-l);width:var(--safe-w);max-width:var(--safe-w);height:var(--safe-h);max-height:var(--safe-h);border-radius:0;margin:0}
.meetikken{display:flex;flex-direction:column}.meetikken main{flex:1;align-content:start}.meetikken .mt-one{min-height:42vh}}
`;

let openNow: ((r: TapResult | null) => void) | null = null;
/** Meetikken is open. */
export const tapping = () => !!openNow;
/** Close Meetikken without a result (the source went away). */
export function closeMeetikken() { openNow?.(null) }

/** Opens the tap screen over the given clock; resolves with the taps and the meter, or null when cancelled. */
export function openMeetikken(c: TapClock): Promise<TapResult | null> {
  if (openNow) openNow(null);
  if (!document.getElementById('meetikkenStyle')) document.head.append(Object.assign(document.createElement('style'), { id: 'meetikkenStyle', textContent: css }));
  const back = document.activeElement as HTMLElement | null;
  const d = document.createElement('dialog');
  d.className = 'dlg meetikken'; d.id = 'meetikken'; d.setAttribute('aria-labelledby', 'mtHeading');
  let meter: Meter | null = c.meter ?? null;
  let taps: number[] = [];
  const meterRow = c.meter
    ? `<p class="small">${uiText('uiLiedjes.maatsoort')} ${c.meter.beats}/${c.meter.unit}${uiText('uiLiedjes.uitHetBlad')}</p>`
    : `<fieldset class="mt-row mt-meter"><legend class="small">${uiText('uiLiedjes.maatsoort')}</legend>${TAP_METERS.map((x, i) =>
      `<label><input type="radio" name="mtMeter" value="${i}"> ${x.label}</label>`).join('')}</fieldset>`;
  d.innerHTML = `<header><div><b id="mtHeading">${uiText('landing.hTap')}</b><span class="small">${esc(c.title)} · ${esc(c.source)}</span></div>
    <button type="button" class="sm" data-mt="cancel" aria-label="${uiAttribute('firstcard.close')}">${icon('x')}</button></header>
    <main>
      <p class="small">${uiText('uiLiedjes.speelHetLiedjeAfEn')} <b>1</b> ${uiText('uiLiedjes.vanElkeMaatOokIn')}</p>
      ${meterRow}
      <div class="mt-row"><button type="button" class="sm" data-mt="play"></button><output aria-label="${uiAttribute('live.position')}"></output></div>
      <button type="button" class="pri mt-one" data-mt="tap" aria-keyshortcuts="Space" aria-label="${uiAttribute('uiLiedjes.tel1')}">1</button>
      <p role="status" aria-live="polite"></p>
      <div class="mt-row"><button type="button" class="sm" data-mt="undo">${icon('undo')} ${uiText('uiLiedjes.laatsteTikWeg')}</button><button type="button" class="sm" data-mt="clear">${uiText('uiOpnames.opnieuw')}</button></div>
    </main>
    <footer><button type="button" data-mt="cancel">${uiText('firstsub.cancel')}</button><button type="button" class="pri" data-mt="done">${labelText('runband.finish')}</button></footer>`;
  document.body.append(d);
  const q = <T extends HTMLElement = HTMLElement>(s: string) => d.querySelector<T>(s)!;
  const one = q<HTMLButtonElement>('[data-mt=tap]'), status = q('[role=status]'), done = q<HTMLButtonElement>('[data-mt=done]');
  let hint = '';
  const paint = () => {
    const playing = c.playing();
    const pb = q<HTMLButtonElement>('[data-mt=play]');
    pb.innerHTML = playing ? `${icon('pause')} ${uiText('uiLiedjes.pauze')}` : `${icon('play')} ${uiText('context.play')}`;
    q('output').textContent = fmtClock(Math.max(0, c.time()));
    one.disabled = !meter;
    status.textContent = !meter ? uiText('uiLiedjes.kiesEerstDeMaatsoort') : hint || tapSummary(taps, meter.beats);
    done.disabled = taps.length < 2 || !meter;
    q<HTMLButtonElement>('[data-mt=undo]').disabled = q<HTMLButtonElement>('[data-mt=clear]').disabled = !taps.length;
  };
  const tap = () => {
    if (!meter) return;
    if (!c.playing()) { hint = uiText('uiLiedjes.startEerstHetAfspelen'); paint(); return }
    hint = '';
    taps = addTap(taps, c.time());
    one.classList.add('hit'); setTimeout(() => one.classList.remove('hit'), 90);
    paint();
  };
  const timer = window.setInterval(paint, 200);
  return new Promise(resolve => {
    const end = (r: TapResult | null) => {
      if (openNow !== end) return;
      openNow = null;
      clearInterval(timer);
      if (d.open) d.close();
      d.remove();
      back?.focus?.({ preventScroll: true });
      resolve(r);
    };
    openNow = end;
    // pointerdown, not click: a tap counts the moment the finger lands.
    one.onpointerdown = e => { e.preventDefault(); tap() };
    d.onclick = e => {
      const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mt]');
      switch (b?.dataset.mt) {
        case 'tap': if (e.detail === 0) tap(); break; // Enter or a screen reader; pointers went through pointerdown
        case 'play': c.toggle(); hint = ''; setTimeout(paint, 60); break;
        case 'undo': taps = taps.slice(0, -1); paint(); break;
        case 'clear': taps = []; paint(); break;
        case 'cancel': end(null); break;
        case 'done': if (meter && taps.length >= 2) end({ taps, meter }); break;
      }
    };
    d.onchange = e => {
      const r = e.target as HTMLInputElement;
      if (r.name === 'mtMeter') { meter = TAP_METERS[+r.value].meter; paint(); one.focus({ preventScroll: true }) }
    };
    d.onkeydown = e => {
      // Keys stay here: the player's own shortcuts (space plays) must not fire under the screen.
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); return }
      if (e.code === 'Space' && !(e.target as HTMLElement).matches('input,select,textarea')) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) tap() }
    };
    // A focused button would also take the space bar as a click on release.
    d.onkeyup = e => { if (e.code === 'Space' && !(e.target as HTMLElement).matches('input,select,textarea')) e.preventDefault() };
    d.addEventListener('cancel', e => { e.preventDefault(); end(null) });
    d.showModal();
    paint();
    (meter ? one : q<HTMLInputElement>('input[name=mtMeter]')).focus({ preventScroll: true });
  });
}
