import { t as uiText, uiAttribute } from './i18n.ts';
// The iframe only accepts a suggestion. The provider owns the real rate.
// Keep this independent of the last practice speed chosen for a local file.
import { RATES } from '../music/stems.ts';
import type { Source } from './player.ts';

export const audioRates = [...RATES, 1.25, 1.5];
const speedLabel = (rate: number) => rate === 1 ? uiText('player.normalRate') : Math.round(rate * 100) + '%';
export function speedPicker(id: 'rSpeed' | 'dkRate' | 'npRate', current: number) {
  const rates = audioRates.includes(current) ? audioRates : [...audioRates, current].sort((a,b) => a-b);
  return `<select class="np-speed" id="${id}" aria-label="${uiAttribute('uiLiedjes.afspeelsnelheid')}" data-tip="${uiAttribute('uiOpnames.afspeelsnelheidDeToonhoogteBlijftGelijk')}">${rates.map(v =>
    `<option value="${v}"${v === current ? ' selected' : ''}>${speedLabel(v)}</option>`).join('')}</select>`;
}

interface IFrameRates {
  getAvailablePlaybackRates?(): number[];
  getPlaybackRate?(): number;
  setPlaybackRate?(rate: number): void;
}
const valid = (rate: unknown): rate is number => typeof rate === 'number' && Number.isFinite(rate) && rate > 0;
export function videoRates(player: () => IFrameRates) {
  let confirmed = 1;
  let update = () => {};
  const rates = () => {
    try {
      const p = player();
      if (!p.setPlaybackRate) return [1];
      const available = p.getAvailablePlaybackRates?.() ?? [];
      return [...new Set([1, ...available.filter(valid)])].sort((a,b) => a - b);
    } catch { return [1] }
  };
  return {
    rates,
    current: () => confirmed,
    listen(fn: () => void) { update = fn },
    changed(value?: number) {
      try {
        const reported = value ?? player().getPlaybackRate?.();
        if (valid(reported)) confirmed = reported;
      } catch { /* A detached frame keeps its last known setting. */ }
      update();
    },
    request(rate: number) {
      if (!rates().includes(rate)) return;
      try { player().setPlaybackRate?.(rate) } catch { /* frame no longer available */ }
    },
  };
}

/** alt: where Spotify's fixed speed leads (E42), a button beside the note. */
export function drawSpeed(select: HTMLSelectElement, source: Source | null, local: number, alt?: { id: string; label: string; run(): void }) {
  const iframe = source?.videoRates;
  const choices = iframe ? iframe.rates() : audioRates;
  const current = iframe ? iframe.current() : local;
  const label = source?.kind === 'spotify' ? uiText('uiLiedjes.spotifyLaatDeAfspeelsnelheidNiet')
    : iframe && choices.length < 2 ? uiText('uiLiedjes.dezeYouTubeVideoBiedtGeen') : '';
  let note = document.getElementById('dkRateNote');
  if (!note) {
    note = Object.assign(document.createElement('span'), { id: 'dkRateNote', className: 'small' });
    select.after(note);
  }
  note.hidden = !label;
  const go = label && alt ? (alt.id === 'file' ? uiText('tm.slowerFile') : uiText('tm.slower', { name: alt.label })) : '';
  if (note.dataset.text !== label + '|' + (alt?.id ?? '') + '|' + go) {
    note.dataset.text = label + '|' + (alt?.id ?? '') + '|' + go;
    note.textContent = label;
    if (go) {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'sm', textContent: go });
      b.dataset.rateAlt = alt!.id;
      note.append(' ', b);
    }
  }
  const b = note.querySelector<HTMLButtonElement>('[data-rate-alt]');
  if (b) b.onclick = () => alt?.run();
  select.hidden = !source?.setRate || choices.length < 2;
  if (select.hidden) return;
  const key = choices.join(',');
  if (select.dataset.rates !== key) {
    select.dataset.rates = key;
    select.replaceChildren(...choices.map(r => new Option(speedLabel(r), String(r))));
  }
  select.value = String(current);
}
