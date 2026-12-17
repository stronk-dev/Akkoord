// The iframe only accepts a suggestion. The provider owns the real rate.
// Keep this independent of the last practice speed chosen for a local file.
import { RATES } from '../music/stems.ts';
import type { Source } from './player.ts';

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

export function drawSpeed(select: HTMLSelectElement, source: Source | null, local: number) {
  const iframe = source?.videoRates;
  const choices = iframe ? iframe.rates() : RATES;
  const current = iframe ? iframe.current() : local;
  const label = source?.kind === 'spotify' ? 'Spotify laat de afspeelsnelheid niet aanpassen.'
    : iframe && choices.length < 2 ? 'Deze YouTube-video biedt geen andere snelheid.' : '';
  let note = document.getElementById('dkRateNote');
  if (!note) {
    note = Object.assign(document.createElement('span'), { id: 'dkRateNote', className: 'small' });
    select.after(note);
  }
  note.hidden = !label;
  note.textContent = label;
  select.hidden = !source?.setRate || choices.length < 2;
  if (select.hidden) return;
  const key = choices.join(',');
  if (select.dataset.rates !== key) {
    select.dataset.rates = key;
    select.replaceChildren(...choices.map(r => new Option(r === 1 ? 'Normaal tempo' : Math.round(r * 100) + '%', String(r))));
  }
  select.value = String(current);
}
